import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/settings/providers/[id]/test/route";
import { LocalCredentialRepository } from "../src/server/local/credentials";
import { openLocalDatabase } from "../src/server/local/database.mjs";
import { bootstrapLocalSession } from "../src/server/local/session";

const host = "127.0.0.1:3100";
const origin = `http://${host}`;
const apiKey = "fixture-stored-provider-key-1234";
let root: string;
let database: ReturnType<typeof openLocalDatabase>;
let store: LocalCredentialRepository;
let id: string;
let headers: Record<string, string>;
let transport: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "mindflow-provider-api-"));
  for (const [name, value] of Object.entries({
    APP_MODE: "local", APP_ORIGIN: origin, PORT: "3100", MINDFLOW_DATA_DIR: root,
    MINDFLOW_KEYRING_JSON: "", MINDFLOW_MASTER_KEY_FILE: "", MINDFLOW_ACTIVE_KEY_VERSION: "v1",
  })) vi.stubEnv(name, value);
  transport = vi.fn().mockRejectedValue(new Error("Unexpected transport"));
  vi.stubGlobal("fetch", transport);
  database = openLocalDatabase();
  store = new LocalCredentialRepository(database);
  ({ id } = await store.add({ provider: "openai", label: "Fixture", secret: Buffer.from(apiKey) }));
  const bootstrap = bootstrapLocalSession(new Request(origin, { method: "POST", headers: { origin, host } }));
  headers = {
    host, origin, cookie: bootstrap.headers.get("set-cookie")!.split(";")[0],
    "x-mindflow-csrf": (await bootstrap.json()).csrfToken,
  };
});

afterEach(() => {
  database.close();
  rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function run(overrides: Record<string, string> = {}) {
  return POST(new Request(origin, { method: "POST", headers: { ...headers, ...overrides } }), {
    params: Promise.resolve({ id }),
  });
}

it("checks session and CSRF before invoking transport, persists a sanitized outcome", async () => {
  expect((await run({ cookie: "" })).status).toBe(401);
  expect((await run({ "x-mindflow-csrf": "" })).status).toBe(403);
  expect(transport).not.toHaveBeenCalled();

  transport.mockResolvedValue(Response.json({ error: { code: "invalid_api_key", message: apiKey } }, { status: 401 }));
  const failed = await run();
  expect(failed.status).toBe(502);
  expect(failed.headers.get("cache-control")).toBe("no-store");
  const result = await failed.json();
  expect(JSON.stringify(result)).not.toContain(apiKey);
  expect(result).toEqual({
    error: "PROVIDER_AUTH_FAILED",
    credential: expect.objectContaining({ id, testStatus: "failed", lastTestAt: expect.any(String) }),
  });
  expect(await store.list()).toEqual([result.credential]);

  transport.mockResolvedValue(new Response("{}"));
  const passed = await run();
  expect(passed.status).toBe(200);
  expect(await passed.json()).toEqual({
    credential: expect.objectContaining({ id, testStatus: "passed", lastTestAt: expect.any(String) }),
  });
});

it.each(["replace", "remove"])("drops a stale provider result after %s", async (action) => {
  transport.mockImplementation(async () => {
    if (action === "replace") await store.replace(id, Buffer.from("replacement-fixture-key-5678"));
    else await store.remove(id);
    return new Response("{}");
  });
  const result = await run();
  expect(result.status).toBe(409);
  expect(await result.json()).toEqual({ error: "CREDENTIAL_CHANGED" });
  const remaining = await store.list();
  expect(remaining).toEqual(action === "replace"
    ? [expect.objectContaining({ maskedSuffix: "5678", testStatus: "untested", lastTestAt: null })] : []);
});
