import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openLocalDatabase } from "../src/server/local/database.mjs";
import { commitLocalGraphOperations } from "../src/server/local/graph-commit";
import { LocalProjectRepository } from "../src/server/local/projects";

let directory: string;
let database: ReturnType<typeof openLocalDatabase>;
let projectId: string;

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "mindflow-commit-"));
  database = openLocalDatabase({ MINDFLOW_DATA_DIR: directory });
  projectId = (await new LocalProjectRepository(database).createProject({ title: "Project" })).id;
});

afterEach(() => {
  database.close();
  rmSync(directory, { recursive: true, force: true });
});

function request() {
  return {
    baseRevision: 0, requestId: randomUUID(), operations: [
      { type: "create_node", tempId: "tmp:new", title: "New", summary: "", kind: "topic", status: "active" },
    ],
  };
}

it("commits once and replays durable receipt on a second connection before revision checking", () => {
  const input = request();
  const second = openLocalDatabase({ MINDFLOW_DATA_DIR: directory });
  try {
    const result = commitLocalGraphOperations(database, projectId, input);
    expect(result).toEqual({ revision: 1, eventId: expect.any(String), temporaryIds: { "tmp:new": expect.any(String) } });
    const reordered = { operations: input.operations.map((op) => ({ ...op, title: " New " })),
      requestId: input.requestId, baseRevision: input.baseRevision };
    expect(commitLocalGraphOperations(second, projectId, reordered)).toEqual(result);
    expect(() => commitLocalGraphOperations(second, projectId, { ...input, operations: [] }))
      .toThrow("GRAPH_REQUEST_CONFLICT");
    expect(() => commitLocalGraphOperations(second, projectId, request())).toThrow("GRAPH_REVISION_CONFLICT");
    const row = database.prepare("SELECT actor_type, operations, inverse FROM graph_events WHERE id = ?").get(result.eventId);
    expect(row?.actor_type).toBe("user");
    const node = expect.objectContaining({ id: result.temporaryIds["tmp:new"], version: 1 });
    expect(JSON.parse(String(row?.operations))).toEqual([{ entity: "node", before: null, after: node }]);
    expect(JSON.parse(String(row?.inverse))).toEqual([{ entity: "node", before: node, after: null }]);
    expect(database.prepare("SELECT count(*) AS count FROM nodes").get()).toEqual({ count: 1 });
  } finally {
    second.close();
  }
});

it("persists no-op idempotency across later graph revisions without an audit event", () => {
  const input = { ...request(), operations: [] };
  const empty = commitLocalGraphOperations(database, projectId, input);
  expect(empty).toEqual({ revision: 0, eventId: null, temporaryIds: {} });
  const created = commitLocalGraphOperations(database, projectId, request());
  const unchanged = { baseRevision: 1, requestId: randomUUID(), operations: [
    { type: "move_node", id: created.temporaryIds["tmp:new"], expectedVersion: 1, x: 0, y: 0, pinned: false },
  ] };
  expect(commitLocalGraphOperations(database, projectId, unchanged))
    .toEqual({ revision: 1, eventId: null, temporaryIds: {} });
  expect(commitLocalGraphOperations(database, projectId, input)).toEqual(empty);
  expect(() => commitLocalGraphOperations(database, projectId, { ...input, baseRevision: 1 }))
    .toThrow("GRAPH_REQUEST_CONFLICT");
  expect(database.prepare("SELECT count(*) AS count FROM graph_events").get()).toEqual({ count: 1 });
});

it("rolls back data, CAS, and events if receipt persistence fails", () => {
  const input = request();
  database.exec("CREATE TRIGGER fail_receipt BEFORE INSERT ON graph_requests BEGIN SELECT RAISE(ABORT, 'fixture'); END");
  expect(() => commitLocalGraphOperations(database, projectId, input)).toThrow("fixture");
  expect(database.prepare("SELECT graph_revision FROM projects").get()).toEqual({ graph_revision: 0 });
  expect(database.prepare("SELECT count(*) AS count FROM graph_events").get()).toEqual({ count: 0 });
  expect(database.prepare("SELECT count(*) AS count FROM nodes").get()).toEqual({ count: 0 });
  database.exec("DROP TRIGGER fail_receipt");
  expect(commitLocalGraphOperations(database, projectId, input).revision).toBe(1);
});

it("rejects invalid, unavailable-project, and protected requests without graph writes", () => {
  const input = request();
  expect(() => commitLocalGraphOperations(database, projectId, { ...input, ownerId: "client" }))
    .toThrow("GRAPH_INVALID_REQUEST");
  expect(() => commitLocalGraphOperations(database, randomUUID(), input)).toThrow("GRAPH_PROJECT_NOT_FOUND");
  expect(() => commitLocalGraphOperations(database, projectId, { ...input, operations: [
    { type: "archive_node", id: randomUUID(), expectedVersion: 1 },
  ] })).toThrow("GRAPH_CONFIRMATION_REQUIRED");
  expect(() => commitLocalGraphOperations(database, projectId, { ...input, operations: [
    { ...input.operations[0], kind: "decision", status: "confirmed" },
  ] })).toThrow("GRAPH_CONFIRMATION_REQUIRED");
  expect(database.prepare("SELECT count(*) AS count FROM graph_requests").get()).toEqual({ count: 0 });
});
