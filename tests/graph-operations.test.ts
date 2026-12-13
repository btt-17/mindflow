import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { graphEventRecord, graphOperationsRequest } from "../src/domain/graph-operations";

const request = { baseRevision: 0, requestId: randomUUID() };

it("validates typed operations, including temporary references and a no-op", () => {
  expect(graphOperationsRequest.safeParse({ ...request, operations: [] }).success).toBe(true);
  const operations = [
    { type: "create_node", tempId: "tmp:idea", title: "Idea", summary: "", kind: "idea", status: "proposed" },
    { type: "create_edge", tempId: "tmp:edge", source: "tmp:idea", target: randomUUID(), relation: "related", rationale: "" },
    { type: "update_node", id: randomUUID(), expectedVersion: 1, fields: {}, sourceMessageIds: [randomUUID()] },
  ];
  expect(graphOperationsRequest.safeParse({ ...request, operations }).success).toBe(true);
  expect(graphOperationsRequest.safeParse({ ...request, operations: Array(21).fill(operations[0]) }).success).toBe(false);
});

it("rejects unknown fields, invalid versions, executable operations and malformed events", () => {
  const id = randomUUID();
  const invalid = [
    { type: "remove_edge", id, expectedVersion: 0 },
    { type: "archive_node", id, expectedVersion: 1, ownerId: id },
    { type: "move_node", id, expectedVersion: 1, x: Infinity, y: 0, pinned: false },
    { type: "update_node", id, expectedVersion: 1, fields: {} },
    { type: "sql", command: "invalid operation" },
  ];
  for (const operation of invalid) {
    expect(graphOperationsRequest.safeParse({ ...request, operations: [operation] }).success).toBe(false);
  }
  expect(graphEventRecord.safeParse({
    ...request, id, projectId: id, revision: 1, requestHash: "a".repeat(64), actorType: "user",
    actorUserId: id, turnId: null, operations: [], inverse: {}, createdAt: "fixture",
  }).success).toBe(false);
});
