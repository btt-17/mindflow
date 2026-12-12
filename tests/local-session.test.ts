import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/local/session/route";
import { localCsrfHeader, localErrorResponse, localSessionCookie, requireLocalSession } from "../src/server/local/session";

const host = "127.0.0.1:3100";
const origin = `http://${host}`;

function request(method: "GET" | "POST" = "POST", overrides: Record<string, string> = {}) {
  return new Request(origin, { method, headers: { host, origin, ...overrides } });
}

async function session() {
  const response = POST(request());
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const authorization = response.headers.get("set-cookie")!;
  expect(authorization).toMatch(/; Path=\/; HttpOnly; SameSite=Strict; Max-Age=28800$/);
  expect(authorization).not.toContain("Domain=");
  const cookie = authorization.split(";")[0];
  const { csrfToken } = await response.json();
  expect(csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(cookie).not.toContain(csrfToken);
  return { cookie, csrfToken };
}

function authorize(input: Request): Response {
  try {
    requireLocalSession(input);
    return new Response(null, { status: 204 });
  } catch (error) {
    return localErrorResponse(error);
  }
}

describe("local installation session", () => {
  beforeEach(() => {
    vi.stubEnv("APP_MODE", "local");
    vi.stubEnv("APP_ORIGIN", origin);
    vi.stubEnv("PORT", "3100");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("accepts a valid session and matching CSRF token", async () => {
    const { cookie, csrfToken } = await session();
    expect(authorize(request("GET", { cookie, origin: "" })).status).toBe(204);
    expect(authorize(request("POST", { cookie, [localCsrfHeader]: csrfToken })).status).toBe(204);
    const renewed = POST(request("POST", { cookie }));
    expect(await renewed.json()).toEqual({ csrfToken });
    expect(renewed.headers.get("set-cookie")).toBeNull();
  });

  it("rejects foreign Host even when forwarded headers match", () => {
    const input = request("POST", { host: "foreign.example", forwarded: `host=${host}`, "x-forwarded-host": host });
    expect(POST(input).status).toBe(403);
    expect(authorize(input).status).toBe(403);
  });

  it.each(["", "null", "http://localhost:3100", "http://127.0.0.1:9000"])(
    "rejects mismatched Origin %j before bootstrap or mutation",
    async (untrustedOrigin) => {
      const { cookie, csrfToken } = await session();
      const input = request("POST", { origin: untrustedOrigin, cookie, [localCsrfHeader]: csrfToken });
      expect(POST(input).status).toBe(403);
      expect(authorize(input).status).toBe(403);
    },
  );

  it("rejects a missing and a crossed CSRF token for a valid session", async () => {
    const { cookie, csrfToken } = await session();
    const other = await session();
    expect(authorize(request("POST", { cookie })).status).toBe(403);
    expect(authorize(request("POST", { cookie, [localCsrfHeader]: other.csrfToken })).status).toBe(403);
    expect(authorize(request("POST", { [localCsrfHeader]: csrfToken })).status).toBe(401);
  });

  it("rejects missing, tampered, duplicate and expired session cookies", async () => {
    vi.useFakeTimers();
    const { cookie } = await session();
    const index = cookie.indexOf("=") + 1;
    const tampered = cookie.slice(0, index) + (cookie[index] === "a" ? "b" : "a") + cookie.slice(index + 1);
    for (const value of ["", tampered, `${cookie}; ${localSessionCookie}=invalid`]) {
      expect(authorize(request("GET", { cookie: value })).status).toBe(401);
    }
    vi.setSystemTime(Date.now() + 8 * 60 * 60 * 1000);
    expect(authorize(request("GET", { cookie })).status).toBe(401);
  });

  it("fails closed in multi-user mode", async () => {
    const { cookie, csrfToken } = await session();
    vi.stubEnv("APP_MODE", "multiuser");
    const input = request("POST", { cookie, [localCsrfHeader]: csrfToken });
    expect(POST(input).status).toBe(503);
    expect(authorize(input).status).toBe(503);
  });
});
