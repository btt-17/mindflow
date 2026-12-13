import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { planGraphOperations } from "../src/domain/graph-planner";
import { openLocalDatabase, readLocalOwner } from "../src/server/local/database.mjs";
import { readLocalGraphState, writeLocalGraphDelta } from "../src/server/local/graph-writer";

let directory: string;
let database: ReturnType<typeof openLocalDatabase>;
const nodeId = randomUUID();
const messageId = randomUUID();
const partialId = randomUUID();
const foreignId = randomUUID();

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "mindflow-writer-"));
  database = openLocalDatabase({ MINDFLOW_DATA_DIR: directory });
  const owner = readLocalOwner(database);
  for (const project of ["p", "foreign"]) {
    database.prepare("INSERT INTO projects (id, owner_id, title) VALUES (?, ?, 'Project')").run(project, owner);
    database.prepare("INSERT INTO threads (project_id, id, title) VALUES (?, 'thread', 'Thread')").run(project);
    database.prepare(`
      INSERT INTO turns (project_id, id, thread_id, request_id, status, base_revision)
      VALUES (?, 'turn', 'thread', 'request', 'completed', 0)
    `).run(project);
  }
  database.prepare("INSERT INTO nodes (project_id, id, title, kind) VALUES ('p', ?, 'Original', 'topic')").run(nodeId);
  const insert = database.prepare(`
    INSERT INTO messages (project_id, id, thread_id, client_request_id, role, content, status)
    VALUES (?, ?, 'thread', 'request', ?, ?, ?)
  `);
  insert.run("p", messageId, "user", "Evidence", "completed");
  insert.run("p", partialId, "assistant", "Partial suggestion", "interrupted");
  insert.run("foreign", foreignId, "user", "Foreign", "completed");
});

afterEach(() => {
  database.close();
  rmSync(directory, { recursive: true, force: true });
});

function read() {
  return readLocalGraphState(database, "p", [messageId, partialId, foreignId])!.state;
}

it("persists a mixed delta and its inverse with exact versions and approved sources", () => {
  const original = read();
  expect([...original.sourceMessages.keys()]).toEqual([messageId]);
  const created = randomUUID();
  const allocations = new Map([["tmp:node", created], ["tmp:edge", randomUUID()]]);
  const plan = planGraphOperations(original, [
    { type: "create_node", tempId: "tmp:node", title: "New", summary: "", kind: "fact", status: "active", sourceMessageIds: [messageId] },
    { type: "create_edge", tempId: "tmp:edge", source: nodeId, target: "tmp:node", relation: "supports", rationale: "Fixture" },
    { type: "move_node", id: nodeId, expectedVersion: 1, x: 2, y: 5, pinned: true },
  ], { allocations });
  database.exec("BEGIN IMMEDIATE");
  writeLocalGraphDelta(database, "p", plan.delta);
  database.exec("COMMIT");
  const updated = read();
  expect(updated.nodes.find(({ id }) => id === created)?.sources).toEqual([...original.sourceMessages.values()]);
  expect(updated.nodes.find(({ id }) => id === nodeId)).toMatchObject({ version: 2, pinned: true, position: { x: 2, y: 5 } });
  expect(updated.edges[0]).toMatchObject({ sourceId: nodeId, targetId: created, version: 1 });

  database.exec("BEGIN IMMEDIATE");
  writeLocalGraphDelta(database, "p", plan.inverse);
  database.exec("COMMIT");
  expect(read()).toEqual(original);
});

it("rejects foreign deltas and protects a node with dependent thread from deletion", () => {
  const original = read();
  const node = original.nodes[0];
  database.prepare("UPDATE threads SET scope_node_id = ? WHERE project_id = 'p'").run(nodeId);
  const moved = { ...node, pinned: true, version: 2 };
  database.exec("BEGIN IMMEDIATE");
  expect(() => writeLocalGraphDelta(database, "p", [
    { entity: "node", before: node, after: moved },
    { entity: "node", before: moved, after: null },
  ])).toThrow("GRAPH_VERSION_CONFLICT");
  database.exec("ROLLBACK");
  expect(read()).toEqual(original);

  database.exec("BEGIN IMMEDIATE");
  expect(() => writeLocalGraphDelta(database, "p", [
    { entity: "node", before: null, after: { ...node, projectId: "foreign" } },
  ])).toThrow("GRAPH_INVALID_STATE");
  database.exec("ROLLBACK");
  expect(readLocalGraphState(database, "foreign", [messageId])?.state.nodes).toEqual([]);
});

it("rejects interrupted provenance even if supplied directly to the writer", () => {
  const original = read();
  const node = original.nodes[0];
  const after = { ...node, version: 2, sources: [
    { projectId: "p", messageId: partialId, sourceType: "assistant" as const, excerpt: "Partial suggestion" },
  ] };
  database.exec("BEGIN IMMEDIATE");
  expect(() => writeLocalGraphDelta(database, "p", [{ entity: "node", before: node, after }]))
    .toThrow("GRAPH_INVALID_SOURCE");
  database.exec("ROLLBACK");
  expect(read()).toEqual(original);
});

it("round-trips an archived merge without deleting its scoped thread", () => {
  const target = randomUUID();
  database.prepare("INSERT INTO nodes (project_id, id, title, kind) VALUES ('p', ?, 'Target', 'topic')").run(target);
  database.prepare("UPDATE threads SET scope_node_id = ? WHERE project_id = 'p'").run(nodeId);
  const original = read();
  const plan = planGraphOperations(original, [{
    type: "merge_nodes", sourceId: nodeId, targetId: target, expectedVersions: { source: 1, target: 1 },
  }], { allocations: new Map(), archiveTime: "2026-12-13T00:00:00Z" });

  database.exec("BEGIN IMMEDIATE");
  writeLocalGraphDelta(database, "p", plan.delta);
  database.exec("COMMIT");
  expect(read().nodes.find(({ id }) => id === nodeId)).toMatchObject({ status: "archived", version: 2 });
  expect(database.prepare("SELECT scope_node_id FROM threads WHERE project_id = 'p'").get())
    .toEqual({ scope_node_id: nodeId });

  database.exec("BEGIN IMMEDIATE");
  writeLocalGraphDelta(database, "p", plan.inverse);
  database.exec("COMMIT");
  expect(read()).toEqual(original);
});
