import { expect, it, vi } from "vitest";
import { testOpenAiCredential } from "../src/server/providers/openai-credential-test";

const secret = Buffer.from("fixture-provider-key-1234");

it("uses the fixed no-redirect endpoint and cancels unread response bodies", async () => {
  const cancel = vi.fn();
  const response = new Response(new ReadableStream({ cancel }));
  const transport = vi.fn().mockResolvedValue(response);
  expect(await testOpenAiCredential(secret, new AbortController().signal, transport)).toBe("passed");
  expect(transport).toHaveBeenCalledOnce();
  expect(transport).toHaveBeenCalledWith("https://api.openai.com/v1/models", {
    method: "GET", redirect: "error", cache: "no-store",
    headers: { Authorization: "Bearer fixture-provider-key-1234" }, signal: expect.any(AbortSignal),
  });
  expect(cancel).toHaveBeenCalledOnce();
});

it.each([
  [401, "invalid_api_key", "PROVIDER_AUTH_FAILED"],
  [403, "", "PROVIDER_AUTH_FAILED"],
  [429, "rate_limit_exceeded", "PROVIDER_RATE_LIMITED"],
  [429, "insufficient_quota", "PROVIDER_QUOTA_EXCEEDED"],
  [429, "credit_balance_exhausted", "PROVIDER_QUOTA_EXCEEDED"],
  [503, "", "PROVIDER_UNAVAILABLE"],
])("maps provider response %s %s to a fixed result", async (status, code, result) => {
  const transport = vi.fn().mockResolvedValue(Response.json({ error: { code, message: "Private body" } }, { status }));
  expect(await testOpenAiCredential(secret, new AbortController().signal, transport)).toBe(result);
});

it("bounds quota parsing and cancels the remainder", async () => {
  const cancel = vi.fn();
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(4097)); },
    cancel,
  });
  const transport = vi.fn().mockResolvedValue(new Response(body, { status: 429 }));
  expect(await testOpenAiCredential(secret, new AbortController().signal, transport)).toBe("PROVIDER_RATE_LIMITED");
  expect(cancel).toHaveBeenCalledOnce();
});

it("sanitizes network, internal timeout and client cancellation", async () => {
  const caller = new AbortController();
  const network = vi.fn().mockRejectedValue(new Error("Private network details"));
  expect(await testOpenAiCredential(secret, caller.signal, network)).toBe("PROVIDER_NETWORK_ERROR");

  const pending = vi.fn((_url: string, { signal }: RequestInit) => new Promise<Response>((_, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));
  expect(await testOpenAiCredential(secret, caller.signal, pending, 5)).toBe("PROVIDER_TIMEOUT");
  const attempt = testOpenAiCredential(secret, caller.signal, pending);
  caller.abort();
  expect(await attempt).toBe("PROVIDER_CANCELLED");
});
