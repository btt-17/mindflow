import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../src/app/api/projects/route";
import { openLocalDatabase } from "../src/server/local/database.mjs";
import { bootstrapLocalSession } from "../src/server/local/session";

const host = "127.0.0.1:3100";
const origin = `http://${host}`;
let dataDirectory: string;

beforeEach(() => {
  dataDirectory = mkdtempSync(join(tmpdir(), "mindflow-project-api-"));
  vi.stubEnv("APP_MODE", "local");
  vi.stubEnv("APP_ORIGIN", origin);
  vi.stubEnv("PORT", "3100");
  vi.stubEnv("MINDFLOW_DATA_DIR", dataDirectory);
});

afterEach(() => {
  rmSync(dataDirectory, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

async function authorizedHeaders(): Promise<Record<string, string>> {
  const bootstrap = bootstrapLocalSession(new Request(origin, { method: "POST", headers: { host, origin } }));
  const { csrfToken } = await bootstrap.json();
  return {
    host, origin, cookie: bootstrap.headers.get("set-cookie")!.split(";")[0],
    "x-mindflow-csrf": csrfToken, "content-type": "application/json",
  };
}

describe("local project API", () => {
  it("sanitizes database failure and prevents caching", async () => {
    const database = openLocalDatabase();
    database.exec("DROP TABLE projects");
    database.close();
    const result = await GET(new Request(origin, { headers: await authorizedHeaders() }));
    expect(result.status).toBe(500);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual({ error: "LOCAL_INTERNAL_ERROR" });
  });

  it("rejects malformed JSON and oversized request bodies without creating a project", async () => {
    const headers = await authorizedHeaders();
    const malformed = await POST(new Request(origin, { method: "POST", headers, body: "not JSON" }));
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: "LOCAL_INVALID_JSON" });
    const oversized = await POST(new Request(origin, { method: "POST", headers, body: " ".repeat(4097) }));
    expect(oversized.status).toBe(413);
    expect(await oversized.json()).toEqual({ error: "LOCAL_BODY_TOO_LARGE" });
    const list = await GET(new Request(origin, { headers }));
    expect(await list.json()).toEqual({ projects: [] });
  });
});
