import { Buffer } from "node:buffer";

type Transport = (url: string, init: RequestInit) => Promise<Response>;
export type ProviderTestResult =
  | "passed"
  | "PROVIDER_AUTH_FAILED"
  | "PROVIDER_RATE_LIMITED"
  | "PROVIDER_QUOTA_EXCEEDED"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_NETWORK_ERROR"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_CANCELLED";

const quotaCodes = new Set([
  "insufficient_quota",
  "billing_hard_limit_reached",
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "project_spend_limit_exceeded",
  "api_key_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
]);

async function isQuotaError(response: Response): Promise<boolean> {
  const reader = response.body?.getReader();
  if (!reader) return false;

  try {
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4096) return false;
      text += decoder.decode(value, { stream: true });
    }
    try {
      const payload = JSON.parse(text + decoder.decode()) as { error?: { code?: unknown; type?: unknown } } | null;
      const code = payload?.error?.code;
      return (typeof code === "string" && quotaCodes.has(code)) || payload?.error?.type === "insufficient_quota";
    } catch {
      return false;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function testOpenAiCredential(
  secret: Uint8Array,
  caller: AbortSignal,
  transport: Transport = fetch,
  timeoutMs = 8000,
): Promise<ProviderTestResult> {
  if (caller.aborted) return "PROVIDER_CANCELLED";
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = AbortSignal.any([caller, deadline]);
  let response: Response | undefined;
  try {
    const key = Buffer.from(secret.buffer, secret.byteOffset, secret.byteLength).toString("ascii");
    response = await transport("https://api.openai.com/v1/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
      redirect: "error",
      signal,
    });
    signal.throwIfAborted();
    if (response.ok) return "passed";
    if (response.status === 401 || response.status === 403) return "PROVIDER_AUTH_FAILED";
    if (response.status !== 429) return "PROVIDER_UNAVAILABLE";
    const quota = await isQuotaError(response);
    signal.throwIfAborted();
    return quota ? "PROVIDER_QUOTA_EXCEEDED" : "PROVIDER_RATE_LIMITED";
  } catch {
    if (caller.aborted) return "PROVIDER_CANCELLED";
    if (deadline.aborted) return "PROVIDER_TIMEOUT";
    return "PROVIDER_NETWORK_ERROR";
  } finally {
    void response?.body?.cancel().catch(() => {});
  }
}
