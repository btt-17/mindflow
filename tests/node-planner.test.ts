import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { GraphOperation } from "../src/domain/graph-operations";
import { planGraphNodes, resolveGraphReference, type NodeSource, type PlannedNode } from "../src/domain/node-planner";

function fixture() {
  const projectId = randomUUID();
  const id = randomUUID();
  const source: NodeSource = { projectId, messageId: randomUUID(), excerpt: "Evidence", sourceType: "user" };
  const node: PlannedNode = {
    id, projectId, title: "A decision", summary: "Original", kind: "decision", status: "confirmed",
    verification: null, position: { x: 7, y: 11 }, pinned: true, version: 3, archivedAt: null, sources: [source],
  };
  const state = { projectId, nodes: [node], sourceMessages: new Map([[source.messageId, source]]) };
  return { state, node, source, options: { allocations: new Map<string, string>() } };
}

it("creates a node with its allocated UUID and complete provenance", () => {
  const { state, source, options } = fixture();
  const id = randomUUID();
  options.allocations.set("tmp:new", id);
  const operation: GraphOperation = {
    type: "create_node", tempId: "tmp:new", title: "Fact", summary: "", kind: "fact",
    status: "active", sourceMessageIds: [source.messageId, source.messageId],
  };
  const result = planGraphNodes(state, [operation], options);
  expect(resolveGraphReference("tmp:new", result.temporaryIds)).toBe(id);
  expect(resolveGraphReference(id, result.temporaryIds)).toBe(id);
  expect(() => resolveGraphReference("tmp:missing", result.temporaryIds)).toThrow("GRAPH_INVALID_TEMP_ID");
  expect(result.delta[0]).toEqual({ before: null, after: {
    id, projectId: state.projectId, title: "Fact", summary: "", kind: "fact", status: "active", archivedAt: null,
    verification: "unverified", position: { x: 0, y: 0 }, pinned: false, version: 1, sources: [source],
  } });
  expect(result.inverse[0]).toEqual({ before: result.delta[0].after, after: null });
  expect(state.nodes).toHaveLength(1);
  expect(() => planGraphNodes(state, [operation, operation], options)).toThrow("GRAPH_INVALID_TEMP_ID");
  options.allocations.set("tmp:new", state.nodes[0].id);
  expect(() => planGraphNodes(state, [operation], options)).toThrow("GRAPH_INVALID_TEMP_ID");
});

it("guards confirmed decisions while allowing explicit changes and independent positioning", () => {
  const { state, node, options } = fixture();
  const input = structuredClone(node);
  const change = { type: "update_node", id: node.id, expectedVersion: 3, fields: { summary: "Updated" } } as const;
  expect(() => planGraphNodes(state, [change], options)).toThrow("GRAPH_CONFIRMATION_REQUIRED");
  const move = { type: "move_node", id: node.id, expectedVersion: 4, x: 4, y: 9, pinned: false } as const;
  const result = planGraphNodes(state, [change, move], { ...options, allowDecisionChange: true });
  const edited = { ...node, summary: "Updated", version: 4 };
  const moved = { ...edited, position: { x: 4, y: 9 }, pinned: false, version: 5 };
  expect(result.delta).toEqual([{ before: node, after: edited }, { before: edited, after: moved }]);
  expect(result.inverse).toEqual([{ before: moved, after: edited }, { before: edited, after: node }]);
  expect(node).toEqual(input);
  expect(planGraphNodes(state, [{ ...move, expectedVersion: 3 }], options).delta[0].after?.status).toBe("confirmed");
});

it("treats unchanged values and repeated provenance as true no-ops", () => {
  const { state, node, source, options } = fixture();
  const result = planGraphNodes(state, [
    { type: "update_node", id: node.id, expectedVersion: 3, fields: { title: node.title }, sourceMessageIds: [source.messageId] },
    { type: "move_node", id: node.id, expectedVersion: 3, ...node.position, pinned: true },
  ], options);
  expect(result.delta).toEqual([]);
  expect(result.inverse).toEqual([]);
});

it("rejects stale versions, nonexistent nodes, and foreign graph or source records", () => {
  const { state, node, source, options } = fixture();
  const update = { type: "update_node", id: node.id, expectedVersion: 3, fields: {} } as const;
  expect(() => planGraphNodes(state, [{ ...update, id: randomUUID() }], options)).toThrow("GRAPH_UNKNOWN_NODE");
  expect(() => planGraphNodes(state, [{ ...update, expectedVersion: 2 }], options)).toThrow("GRAPH_VERSION_CONFLICT");
  const foreign = { ...source, projectId: randomUUID() };
  const foreignState = { ...state, sourceMessages: new Map([[source.messageId, foreign]]) };
  expect(() => planGraphNodes(foreignState, [{ ...update, sourceMessageIds: [source.messageId] }], options))
    .toThrow("GRAPH_INVALID_SOURCE");
  expect(() => planGraphNodes({ ...state, projectId: foreign.projectId }, [], options)).toThrow("GRAPH_INVALID_STATE");
});

it("requires valid provenance before verifying a fact", () => {
  const { state, node, source, options } = fixture();
  const fact: PlannedNode = { ...node, kind: "fact", status: "active", verification: "unverified", sources: [] };
  const update = { type: "update_node", id: fact.id, expectedVersion: 3, fields: { verification: "verified" } } as const;
  const withoutSource = { ...state, nodes: [fact] };

  expect(() => planGraphNodes(withoutSource, [update], options)).toThrow("GRAPH_INVALID_SOURCE");
  expect(() => planGraphNodes(withoutSource, [{ ...update, sourceMessageIds: [randomUUID()] }], options))
    .toThrow("GRAPH_INVALID_SOURCE");

  const attached = planGraphNodes(withoutSource, [{ ...update, sourceMessageIds: [source.messageId] }], options);
  expect(attached.delta[0].after).toMatchObject({ verification: "verified", sources: [source], pinned: true, version: 4 });
  const withSource = { ...state, nodes: [{ ...fact, sources: [source] }] };
  expect(planGraphNodes(withSource, [update], options).delta[0].after?.sources).toEqual([source]);
});

it("requires trusted authorization for decision status and kind transitions", () => {
  const { state, node, options } = fixture();
  const proposed: PlannedNode = { ...node, status: "proposed" };
  const draft = { ...state, nodes: [proposed] };
  const update = { type: "update_node", id: node.id, expectedVersion: 3 } as const;
  const activate = { ...update, fields: { status: "active" } } as const;
  const convert = { ...update, fields: { kind: "idea", status: "active" } } as const;
  const idea = { ...state, nodes: [{ ...node, kind: "idea" as const, status: "active" as const }] };

  expect(() => planGraphNodes(draft, [activate], options)).toThrow("GRAPH_CONFIRMATION_REQUIRED");
  expect(() => planGraphNodes(draft, [convert], options)).toThrow("GRAPH_CONFIRMATION_REQUIRED");
  expect(() => planGraphNodes(idea, [{ ...update, fields: { kind: "decision" } }], options))
    .toThrow("GRAPH_CONFIRMATION_REQUIRED");
  expect(planGraphNodes(draft, [{ ...update, fields: { title: "Draft edit" } }], options).delta[0].after)
    .toMatchObject({ status: "proposed", pinned: true, title: "Draft edit" });
  expect(planGraphNodes(draft, [activate], { ...options, allowDecisionChange: true }).delta[0].after)
    .toMatchObject({ status: "active", kind: "decision", pinned: true, version: 4 });
});
