import { expect, test } from "@playwright/test";

test("bootstraps a same-origin session with an HttpOnly cookie", async ({ page, context }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const response = await fetch("/api/local/session", { method: "POST" });
    return { status: response.status, csrf: (await response.json()).csrfToken, cookies: document.cookie };
  });
  expect(result.status).toBe(200);
  expect(result.csrf).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(result.cookies).not.toContain("mindflow_local_session");
  expect(await context.cookies()).toContainEqual(expect.objectContaining({
    name: "mindflow_local_session", httpOnly: true, sameSite: "Strict", path: "/",
  }));
});

test("rejects a foreign Host even with matching forwarded headers", async ({ request, baseURL }) => {
  const trustedOrigin = new URL(baseURL!);
  const response = await request.post("/api/local/session", {
    headers: {
      host: "foreign.example",
      origin: trustedOrigin.origin,
      "x-forwarded-host": trustedOrigin.host,
    },
  });
  expect(response.status()).toBe(403);
  expect(response.headers()["set-cookie"]).toBeUndefined();
});
