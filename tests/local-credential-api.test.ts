import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "../src/app/api/settings/providers/route";
import { bootstrapLocalSession } from "../src/server/local/session";

const host = "127.0.0.1:3100";
const origin = `http://${host}`;
const endpoint = `${origin}/api/settings/providers`;
const apiKey = "local-credential-fixture-4444";
let root: string;
let headers: Record<string, string>;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "mindflow-credential-api-"));
  vi.stubEnv("APP_MODE", "local");
  vi.stubEnv("APP_ORIGIN", origin);
  vi.stubEnv("PORT", "3100");
  vi.stubEnv("MINDFLOW_DATA_DIR", root);
  vi.stubEnv("MINDFLOW_KEYRING_JSON", "");
  vi.stubEnv("MINDFLOW_MASTER_KEY_FILE", "");
  vi.stubEnv("MINDFLOW_ACTIVE_KEY_VERSION", "v1");
  const bootstrap = bootstrapLocalSession(new Request(origin, { method: "POST", headers: { origin, host } }));
  headers = {
    host, origin, cookie: bootstrap.headers.get("set-cookie")!.split(";")[0],
    "x-mindflow-csrf": (await bootstrap.json()).csrfToken, "content-type": "application/json",
  };
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

function post(body: string) {
  return POST(new Request(endpoint, { method: "POST", headers, body }));
}

it("rejects malformed and oversized input without persisting a key", async () => {
  const invalid = await post(`{"apiKey":"${apiKey}"`);
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({ error: "LOCAL_INVALID_JSON" });
  const oversized = await post(" ".repeat(32 * 1024 + 1));
  expect(oversized.status).toBe(413);
  expect(await oversized.json()).toEqual({ error: "LOCAL_BODY_TOO_LARGE" });
  const list = await GET(new Request(endpoint, { headers }));
  expect(await list.json()).toEqual({ credentials: [] });
});

it("sanitizes vault errors without returning key or filesystem details", async () => {
  vi.stubEnv("MINDFLOW_MASTER_KEY_FILE", join(root, "missing.key"));
  const response = await post(JSON.stringify({ provider: "openai", label: "Fixture", apiKey }));
  expect(response.status).toBe(500);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ error: "LOCAL_INTERNAL_ERROR" });
});
