import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { GraphOperation } from "../src/domain/graph-operations";
import { openLocalDatabase } from "../src/server/local/database.mjs";
import { commitLocalGraphHistory, commitLocalGraphOperations, previewLocalGraphOperations } from "../src/server/local/graph-commit";
import { readLocalGraphState } from "../src/server/local/graph-writer";
import { LocalProjectRepository } from "../src/server/local/projects";

let directory: string;
let database: ReturnType<typeof openLocalDatabase>;
let projectId: string;

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "mindflow-history-"));
  database = openLocalDatabase({ MINDFLOW_DATA_DIR: directory });
  projectId = (await new LocalProjectRepository(database).createProject({ title: "Project" })).id;
});

afterEach(() => {
  database.close();
  rmSync(directory, { recursive: true, force: true });
});

const input = (baseRevision: number) => ({ baseRevision, requestId: randomUUID() });
const topic = (name: string): GraphOperation => ({
  type: "create_node", tempId: `tmp:${name}`, title: name, summary: "", kind: "topic", status: "active",
});
const read = () => readLocalGraphState(database, projectId, [])!;

it("replays durable undo/redo across restart and clears redo only on an edit", () => {
  const created = commitLocalGraphOperations(database, projectId, { ...input(0), operations: [topic("first")] });
  const undoInput = input(1);
  const undone = commitLocalGraphHistory(database, projectId, "undo", undoInput);
  expect(undone.revision).toBe(2);
  expect(read().state.nodes).toEqual([]);

  database.close();
  database = openLocalDatabase({ MINDFLOW_DATA_DIR: directory });
  expect(commitLocalGraphHistory(database, projectId, "undo", undoInput)).toEqual(undone);
  expect(() => commitLocalGraphHistory(database, projectId, "redo", undoInput)).toThrow("GRAPH_REQUEST_CONFLICT");
  expect(() => commitLocalGraphHistory(database, projectId, "redo", input(1))).toThrow("GRAPH_REVISION_CONFLICT");
  expect(commitLocalGraphOperations(database, projectId, { ...input(2), operations: [] }).revision).toBe(2);

  const redoInput = input(2);
  const redone = commitLocalGraphHistory(database, projectId, "redo", redoInput);
  expect(redone.revision).toBe(3);
  expect(commitLocalGraphHistory(database, projectId, "redo", redoInput)).toEqual(redone);
  expect(read().state.nodes[0]).toMatchObject({ id: created.temporaryIds["tmp:first"], version: 1 });
  expect(database.prepare("SELECT action, target_event_id FROM graph_history ORDER BY rowid").all()).toEqual([
    { action: "undo", target_event_id: created.eventId }, { action: "redo", target_event_id: created.eventId },
  ]);

  commitLocalGraphHistory(database, projectId, "undo", input(3));
  commitLocalGraphOperations(database, projectId, { ...input(4), operations: [topic("fork")] });
  expect(commitLocalGraphHistory(database, projectId, "redo", input(5)))
    .toEqual({ eventId: null, revision: 5, temporaryIds: {} });
  expect(read().state.nodes.map(({ title }) => title)).toEqual(["fork"]);
});

it("rejects undo with a dependent thread and leaves revision, rows and audit intact", () => {
  const created = commitLocalGraphOperations(database, projectId, { ...input(0), operations: [topic("scoped")] });
  database.prepare("INSERT INTO threads (project_id, id, scope_node_id, title) VALUES (?, 'scope', ?, 'Thread')")
    .run(projectId, created.temporaryIds["tmp:scoped"]);
  expect(() => commitLocalGraphHistory(database, projectId, "undo", input(1))).toThrow("GRAPH_VERSION_CONFLICT");
  expect(read().project.graphRevision).toBe(1);
  expect(read().state.nodes).toHaveLength(1);
  expect(database.prepare("SELECT count(*) AS count FROM graph_history").get()).toEqual({ count: 0 });
  expect(database.prepare("SELECT count(*) AS count FROM graph_requests").get()).toEqual({ count: 1 });
});

it("undoes and redoes confirmed merge with exact archive and provenance snapshots", () => {
  const messageId = randomUUID();
  database.prepare("INSERT INTO threads (project_id, id, title) VALUES (?, 'thread', 'Thread')").run(projectId);
  database.prepare(`
    INSERT INTO turns (project_id, id, thread_id, request_id, status, base_revision)
    VALUES (?, 'turn', 'thread', 'context', 'completed', 0)
  `).run(projectId);
  database.prepare(`
    INSERT INTO messages (project_id, id, thread_id, client_request_id, role, content, status)
    VALUES (?, ?, 'thread', 'context', 'user', 'Evidence', 'completed')
  `).run(projectId, messageId);
  const created = commitLocalGraphOperations(database, projectId, {
    ...input(0), operations: [{ ...topic("source"), sourceMessageIds: [messageId] }, topic("target"),
      { type: "create_edge", tempId: "tmp:link", source: "tmp:source", target: "tmp:target", relation: "related", rationale: "Evidence" }],
  });
  const original = read().state;
  const merge = { ...input(1), operations: [{
    type: "merge_nodes", sourceId: created.temporaryIds["tmp:source"], targetId: created.temporaryIds["tmp:target"],
    expectedVersions: { source: 1, target: 1 },
  }] };
  const preview = previewLocalGraphOperations(database, projectId, merge);
  commitLocalGraphOperations(database, projectId, merge, preview.confirmationToken!);
  const merged = read().state;
  expect(merged.edges).toEqual([]);
  expect(merged.nodes.every(({ sources }) => sources[0]?.messageId === messageId)).toBe(true);
  commitLocalGraphHistory(database, projectId, "undo", input(2));
  expect(read().state).toEqual(original);
  commitLocalGraphHistory(database, projectId, "redo", input(3));
  expect(read().state).toEqual(merged);
});

it("fails closed when stored inverse disagrees with the forward audit event", () => {
  const created = commitLocalGraphOperations(database, projectId, { ...input(0), operations: [topic("original")] });
  database.prepare("UPDATE graph_events SET inverse = '[]' WHERE id = ?").run(created.eventId);
  expect(() => commitLocalGraphHistory(database, projectId, "undo", input(1))).toThrow("GRAPH_INVALID_STATE");
  expect(read().project.graphRevision).toBe(1);
  expect(read().state.nodes.map(({ title }) => title)).toEqual(["original"]);
});
