import { z } from "zod";
import { withLocalCredentials } from "../../../../../../server/local/credential-api";
import { localJson } from "../../../../../../server/local/session";
import { testOpenAiCredential, type ProviderTestResult } from "../../../../../../server/providers/openai-credential-test";

export const runtime = "nodejs";

const credentialId = z.uuid();
const failureStatus: Record<Exclude<ProviderTestResult, "passed" | "PROVIDER_CANCELLED">, number> = {
  PROVIDER_AUTH_FAILED: 502,
  PROVIDER_RATE_LIMITED: 429,
  PROVIDER_QUOTA_EXCEEDED: 429,
  PROVIDER_TIMEOUT: 504,
  PROVIDER_NETWORK_ERROR: 502,
  PROVIDER_UNAVAILABLE: 502,
};

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withLocalCredentials(request, async (store) => {
    const { id } = await params;
    if (!credentialId.safeParse(id).success) return localJson({ error: "INVALID_CREDENTIAL_ID" }, 400);

    const attempt = await store.withPlaintext(id, async (secret, { generation, provider }) => {
      if (provider !== "openai") throw new Error("Unsupported credential provider.");
      return { generation, result: await testOpenAiCredential(secret, request.signal) };
    });
    if (!attempt) return localJson({ error: "CREDENTIAL_NOT_FOUND" }, 404);
    const { generation, result } = attempt;
    if (result === "PROVIDER_CANCELLED" || request.signal.aborted) {
      return localJson({ error: "PROVIDER_CANCELLED" }, 408);
    }
    const credential = await store.recordTest(id, generation, result === "passed" ? "passed" : "failed");
    if (!credential) return localJson({ error: "CREDENTIAL_CHANGED" }, 409);
    return result === "passed"
      ? localJson({ credential })
      : localJson({ error: result, credential }, failureStatus[result]);
  });
}
