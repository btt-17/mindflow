import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readConfig } from "../../lib/config.mjs";

export const localSessionCookie = "mindflow_local_session";
export const localCsrfHeader = "x-mindflow-csrf";
const sessionSeconds = 8 * 60 * 60;

const localGlobals = globalThis as typeof globalThis & { mindflowLocalSessionKey?: Buffer };
// Share the signing key across route modules within one local server process.
const signingKey = localGlobals.mindflowLocalSessionKey ??= randomBytes(32);

export class LocalRequestError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

export function localJson(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function localErrorResponse(error: unknown): Response {
  if (error instanceof LocalRequestError) return localJson({ error: error.code }, error.status);
  return localJson({ error: "LOCAL_INTERNAL_ERROR" }, 500);
}

function trustedOrigin(request: Request): string {
  let origin: string;
  try {
    origin = readConfig().origin;
  } catch {
    throw new LocalRequestError(503, "LOCAL_MODE_UNAVAILABLE");
  }

  if (request.headers.get("host") !== new URL(origin).host) {
    throw new LocalRequestError(403, "LOCAL_HOST_MISMATCH");
  }
  return origin;
}

function requireOrigin(request: Request, origin: string) {
  if (request.headers.get("origin") !== origin) {
    throw new LocalRequestError(403, "LOCAL_ORIGIN_MISMATCH");
  }
}

function signature(purpose: "session" | "csrf", origin: string, value: string) {
  return createHmac("sha256", signingKey).update(JSON.stringify([purpose, origin, value])).digest("base64url");
}

function matches(actual: string | null, expected: string) {
  if (!actual || !/^[A-Za-z0-9_-]{43}$/.test(actual)) return false;
  return timingSafeEqual(Buffer.from(actual, "ascii"), Buffer.from(expected, "ascii"));
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function verifiedSession(request: Request, origin: string): string | null {
  const prefix = `${localSessionCookie}=`;
  const values = request.headers.get("cookie")?.split(";").map((item) => item.trim())
    .filter((item) => item.startsWith(prefix));
  if (values?.length !== 1) return null;
  const value = values[0].slice(prefix.length);
  const parts = /^([A-Za-z0-9_-]{43})\.([0-9]{1,13})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!parts || Number(parts[2]) <= nowSeconds()) return null;
  return matches(parts[3], signature("session", origin, `${parts[1]}.${parts[2]}`)) ? value : null;
}

export function bootstrapLocalSession(request: Request): Response {
  const origin = trustedOrigin(request);
  requireOrigin(request, origin);

  const headers = new Headers({ "Cache-Control": "no-store" });
  let session = verifiedSession(request, origin);
  if (!session) {
    const payload = `${randomBytes(32).toString("base64url")}.${nowSeconds() + sessionSeconds}`;
    session = `${payload}.${signature("session", origin, payload)}`;
    headers.set("Set-Cookie", `${localSessionCookie}=${session}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${sessionSeconds}`);
  }
  return Response.json({ csrfToken: signature("csrf", origin, session) }, { headers });
}

export function requireLocalSession(request: Request): void {
  const origin = trustedOrigin(request);
  const mutation = request.method !== "GET" && request.method !== "HEAD";
  if (mutation) requireOrigin(request, origin);

  const session = verifiedSession(request, origin);
  if (!session) throw new LocalRequestError(401, "LOCAL_SESSION_REQUIRED");
  if (mutation && !matches(request.headers.get(localCsrfHeader), signature("csrf", origin, session))) {
    throw new LocalRequestError(403, "LOCAL_CSRF_INVALID");
  }
}
