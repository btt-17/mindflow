import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("guards credential CRUD and returns only public metadata", async ({ request, baseURL }) => {
  const endpoint = "/api/settings/providers";
  const origin = new URL(baseURL!).origin;
  const apiKey = `fixture-${randomUUID()}-1111`;
  const input = { apiKey, provider: "openai", label: `Fixture-${randomUUID()}` };
  expect((await request.get(endpoint)).status()).toBe(401);
  const bootstrap = await request.post("/api/local/session", { headers: { origin } });
  expect(bootstrap.status()).toBe(200);
  const { csrfToken } = await bootstrap.json();
  const headers = { origin, "x-mindflow-csrf": csrfToken };
  const missingTest = `${endpoint}/${randomUUID()}/test`;
  expect((await request.post(missingTest, { headers: { origin } })).status()).toBe(403);
  expect((await request.post(missingTest, { headers })).status()).toBe(404);

  const noCsrf = await request.post(endpoint, { headers: { origin }, data: input });
  expect(noCsrf.status()).toBe(403);
  const injected = await request.post(endpoint, { headers, data: { ...input, ownerId: randomUUID() } });
  expect(injected.status()).toBe(400);
  expect(await injected.json()).toEqual({ error: "INVALID_CREDENTIAL_INPUT" });

  const keyAsLabel = await request.post(endpoint, { headers, data: { ...input, label: apiKey } });
  expect(keyAsLabel.status()).toBe(400);
  expect(await keyAsLabel.text()).not.toContain(apiKey);

  const add = await request.post(endpoint, { headers, data: input });
  expect(add.status()).toBe(201);
  expect(add.headers()["cache-control"]).toBe("no-store");
  expect(await add.text()).not.toContain(apiKey);
  const { credential } = await add.json();
  expect(credential).toEqual({
    id: expect.any(String), label: input.label, provider: input.provider, maskedSuffix: "1111",
    createdAt: expect.any(String), lastTestAt: null, testStatus: "untested",
  });
  const target = `${endpoint}/${credential.id}`;
  try {
    const list = await request.get(endpoint);
    expect(list.headers()["cache-control"]).toBe("no-store");
    expect(await list.text()).not.toContain(apiKey);
    expect((await list.json()).credentials).toContainEqual(credential);
    const replacement = { apiKey: `fixture-${randomUUID()}-2222` };
    expect((await request.patch(target, { headers: { origin }, data: replacement })).status()).toBe(403);
    expect((await request.patch(target, { headers, data: { apiKey: input.label } })).status()).toBe(400);
    const updated = await request.patch(target, { headers, data: replacement });
    expect(updated.status()).toBe(200);
    expect(updated.headers()["cache-control"]).toBe("no-store");
    expect(await updated.text()).not.toContain(replacement.apiKey);
    expect(await updated.json()).toEqual({ credential: { ...credential, maskedSuffix: "2222" } });

    const wrongOrigin = await request.delete(target, { headers: { ...headers, origin: "http://localhost:3100" } });
    expect(wrongOrigin.status()).toBe(403);
    const removed = await request.delete(target, { headers });
    expect(removed.status()).toBe(204);
    expect(removed.headers()["cache-control"]).toBe("no-store");
    expect((await request.patch(target, { headers, data: replacement })).status()).toBe(404);
    expect((await request.delete(target, { headers })).status()).toBe(404);
    expect((await (await request.get(endpoint)).json()).credentials).not.toContainEqual(
      expect.objectContaining({ id: credential.id }),
    );
  } finally {
    await request.delete(target, { headers });
  }
});
