import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("guards graph writes and exposes preview, confirmed edits and persisted history", async ({ request, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  expect((await request.get(`/api/projects/${randomUUID()}/events`)).status()).toBe(401);
  const session = await request.post("/api/local/session", { headers: { origin } });
  const { csrfToken } = await session.json();
  const headers = { origin, "x-mindflow-csrf": csrfToken };
  const projectResponse = await request.post("/api/projects", { headers, data: { title: "Graph API test" } });
  expect(projectResponse.status()).toBe(201);
  const { project } = await projectResponse.json();
  const graph = `/api/projects/${project.id}/graph`;
  const eventPath = `/api/projects/${project.id}/events`;
  const body = (baseRevision: number) => ({ baseRevision, requestId: randomUUID() });
  const create = { ...body(0), operations: [
    { type: "create_node", tempId: "tmp:note", title: "Saved note", summary: "", kind: "topic", status: "active" },
  ] };
  expect((await request.post(`${graph}/operations`, { headers: { origin }, data: create })).status()).toBe(403);
  expect((await request.post(`${graph}/operations`, { headers, data: { ...create, ownerId: randomUUID() } })).status()).toBe(400);
  const committed = await request.post(`${graph}/operations`, { headers, data: create });
  expect(committed.status()).toBe(200);
  expect(committed.headers()["cache-control"]).toBe("no-store");
  const receipt = await committed.json();
  expect(receipt.revision).toBe(1);
  const id = receipt.temporaryIds["tmp:note"];
  const stale = await request.post(`${graph}/operations`, { headers, data: { ...create, requestId: randomUUID() } });
  expect(stale.status()).toBe(409);
  expect(await stale.json()).toEqual({ error: "GRAPH_REVISION_CONFLICT" });

  const archive = { ...body(1), operations: [{ type: "archive_node", id, expectedVersion: 1 }] };
  const blocked = await request.post(`${graph}/operations`, { headers, data: archive });
  expect(blocked.status()).toBe(409);
  expect(await blocked.json()).toEqual({ error: "GRAPH_CONFIRMATION_REQUIRED" });
  const preview = await request.post(`${graph}/preview`, { headers, data: archive });
  expect(preview.status()).toBe(200);
  expect(preview.headers()["cache-control"]).toBe("no-store");
  const plan = await preview.json();
  expect(plan).toMatchObject({ requiresConfirmation: true, summary: { archivedNodes: ["Saved note"] } });
  const wrongToken = await request.post(`${graph}/operations`, {
    headers, data: { ...archive, confirmationToken: "tampered" },
  });
  expect(wrongToken.status()).toBe(409);
  expect(await wrongToken.json()).toEqual({ error: "GRAPH_CONFIRMATION_INVALID" });
  const confirmed = await request.post(`${graph}/operations`, {
    headers, data: { ...archive, confirmationToken: plan.confirmationToken },
  });
  expect(confirmed.status()).toBe(200);
  expect((await confirmed.json()).revision).toBe(2);
  const persisted = await request.get(graph);
  expect((await persisted.json()).graph).toMatchObject({
    project: { graphRevision: 2 }, nodes: [{ id, title: "Saved note", status: "archived" }],
  });

  const oversized = await request.post(`${graph}/undo`, {
    headers: { ...headers, "content-type": "application/json" }, data: " ".repeat(1025),
  });
  expect(oversized.status()).toBe(413);
  expect(await oversized.json()).toEqual({ error: "LOCAL_BODY_TOO_LARGE" });
  const undo = await request.post(`${graph}/undo`, { headers, data: body(2) });
  expect(undo.status()).toBe(200);
  expect((await undo.json()).revision).toBe(3);
  const redo = await request.post(`${graph}/redo`, { headers, data: body(3) });
  expect(redo.status()).toBe(200);
  expect((await redo.json()).revision).toBe(4);
  const timeline = await request.get(eventPath);
  expect(timeline.status()).toBe(200);
  expect(timeline.headers()["cache-control"]).toBe("no-store");
  expect((await timeline.json()).events).toMatchObject([
    { action: "redo", revision: 4 }, { action: "undo", revision: 3 },
    { action: "edit", revision: 2 }, { action: "edit", revision: 1 },
  ]);
  const earlier = await request.get(`${eventPath}?before=2`);
  expect((await earlier.json()).events).toMatchObject([{ revision: 1 }]);
  const missing = await request.get(`/api/projects/${randomUUID()}/events`);
  expect(missing.status()).toBe(404);
  expect(await missing.json()).toEqual({ error: "GRAPH_PROJECT_NOT_FOUND" });
});
