import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("creates and reads projects through the guarded local API", async ({ request, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const unauthorized = await request.get("/api/projects");
  expect(unauthorized.status()).toBe(401);
  expect(unauthorized.headers()["cache-control"]).toBe("no-store");
  const bootstrap = await request.post("/api/local/session", { headers: { origin } });
  expect(bootstrap.ok()).toBe(true);
  const { csrfToken } = await bootstrap.json();
  const invalidCsrf = await request.post("/api/projects", { headers: { origin }, data: { title: "Denied" } });
  expect(invalidCsrf.status()).toBe(403);

  const headers = { origin, "x-mindflow-csrf": csrfToken };
  const wrongOrigin = await request.post("/api/projects", {
    headers: { ...headers, origin: "http://localhost:3100" }, data: { title: "Denied" },
  });
  expect(wrongOrigin.status()).toBe(403);
  const forgedOwner = await request.post("/api/projects", { headers, data: { title: "Denied", ownerId: randomUUID() } });
  expect(forgedOwner.status()).toBe(400);
  expect(await forgedOwner.json()).toEqual({ error: "INVALID_PROJECT_INPUT" });

  const title = `Project ${randomUUID()}`;
  const created = await request.post("/api/projects", { headers, data: { title: ` ${title} ` } });
  expect(created.status()).toBe(201);
  expect(created.headers()["cache-control"]).toBe("no-store");
  const { project } = await created.json();
  expect(project).toEqual({ id: expect.any(String), title, graphRevision: 0, archivedAt: null });

  const list = await request.get("/api/projects");
  expect(list.headers()["cache-control"]).toBe("no-store");
  expect((await list.json()).projects).toContainEqual(project);
  const snapshot = await request.get(`/api/projects/${project.id}/graph`);
  expect(snapshot.status()).toBe(200);
  expect(snapshot.headers()["cache-control"]).toBe("no-store");
  expect(await snapshot.json()).toEqual({ graph: { project, nodes: [], edges: [] } });
  expect((await request.get(`/api/projects/${randomUUID()}/graph`)).status()).toBe(404);
  expect((await request.get("/api/projects/not-a-uuid/graph")).status()).toBe(400);
});
