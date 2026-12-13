import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { EdgeRelation, GraphEdge } from "../src/domain/graph";
import type { GraphOperation } from "../src/domain/graph-operations";
import { planGraphOperations, type GraphPlanningState } from "../src/domain/graph-planner";

function fixture() {
  const projectId = randomUUID();
  const ids = [randomUUID(), randomUUID(), randomUUID()].sort();
  const [a, b, c] = ids;
  const state: GraphPlanningState = {
    projectId, edges: [], sourceMessages: new Map(),
    nodes: ids.map((id) => ({
      id, projectId, title: "Topic", summary: "", kind: "topic", status: "active",
      position: { x: 0, y: 0 }, pinned: false, version: 1, verification: null, sources: [], archivedAt: null,
    })),
  };
  const allocations = new Map(["tmp:new", "tmp:one", "tmp:two", "tmp:three"].map((temp) => [temp, randomUUID()]));
  return { state, a, b, c, options: { allocations } };
}

function edge(tempId: string, source: string, target: string, relation: EdgeRelation): GraphOperation {
  return { type: "create_edge", tempId, source, target, relation, rationale: "Why" };
}

it("resolves earlier temporary nodes and produces a mixed exact inverse", () => {
  const { state, a, options } = fixture();
  const input = structuredClone(state);
  const result = planGraphOperations(state, [
    { type: "create_node", tempId: "tmp:new", title: "New", summary: "", kind: "topic", status: "active" },
    edge("tmp:one", "tmp:new", a, "depends_on"),
    { type: "move_node", id: a, expectedVersion: 1, x: 1, y: 2, pinned: true },
  ], options);
  expect(result.delta.map(({ entity }) => entity)).toEqual(["node", "edge", "node"]);
  expect(result.delta[1]).toEqual({ entity: "edge", before: null, after: {
    id: options.allocations.get("tmp:one"), projectId: state.projectId, sourceId: options.allocations.get("tmp:new"),
    targetId: a, relation: "depends_on", rationale: "Why", version: 1,
  } });
  expect(result.inverse).toEqual([...result.delta].reverse().map((change) => ({
    ...change, before: change.after, after: change.before,
  })));
  expect(state).toEqual(input);
  expect(() => planGraphOperations(state, [edge("tmp:one", "tmp:new", a, "depends_on")], options))
    .toThrow("GRAPH_INVALID_TEMP_ID");
});

it.each(["related", "contradicts"] as const)("canonicalizes %s endpoints and rejects reverse duplicates", (relation) => {
  const { state, a, b, options } = fixture();
  const operation = edge("tmp:one", b, a, relation);
  const result = planGraphOperations(state, [operation], options);
  expect(result.delta[0].after).toMatchObject({ sourceId: a, targetId: b });
  expect(() => planGraphOperations(state, [operation, edge("tmp:two", a, b, relation)], options))
    .toThrow("GRAPH_DUPLICATE_EDGE");
});

it("rejects hierarchy cycles while permitting multiple parents and non-hierarchy cycles", () => {
  const { state, a, b, c, options } = fixture();
  expect(() => planGraphOperations(state, [
    edge("tmp:one", a, b, "hierarchy"), edge("tmp:two", b, c, "hierarchy"), edge("tmp:three", c, a, "hierarchy"),
  ], options)).toThrow("GRAPH_HIERARCHY_CYCLE");
  expect(planGraphOperations(state, [
    edge("tmp:one", a, c, "hierarchy"), edge("tmp:two", b, c, "hierarchy"), edge("tmp:three", c, a, "depends_on"),
  ], options).delta).toHaveLength(3);
  expect(planGraphOperations(state, [
    edge("tmp:one", a, b, "depends_on"), edge("tmp:two", b, a, "depends_on"),
  ], options).delta).toHaveLength(2);
});

it("rejects missing, archived, foreign, and self endpoints", () => {
  const { state, a, b, options } = fixture();
  expect(() => planGraphOperations(state, [edge("tmp:one", a, a, "related")], options)).toThrow("GRAPH_SELF_EDGE");
  expect(() => planGraphOperations(state, [edge("tmp:one", a, randomUUID(), "related")], options)).toThrow("GRAPH_UNKNOWN_NODE");
  const archived: GraphPlanningState = {
    ...state, nodes: state.nodes.map((node) => node.id === b ? { ...node, status: "archived" } : node),
  };
  expect(() => planGraphOperations(archived, [edge("tmp:one", a, b, "related")], options)).toThrow("GRAPH_UNKNOWN_NODE");
  const foreign = { ...state, nodes: [...state.nodes, { ...state.nodes[0], id: randomUUID(), projectId: randomUUID() }] };
  expect(() => planGraphOperations(foreign, [], options)).toThrow("GRAPH_INVALID_STATE");
});

it("removes only a matching edge version and permits sequential replacement", () => {
  const { state, a, b, options } = fixture();
  const old: GraphEdge = {
    id: randomUUID(), projectId: state.projectId, sourceId: a, targetId: b, relation: "hierarchy", rationale: "Original", version: 3,
  };
  const saved = { ...state, edges: [old] };
  const remove = { type: "remove_edge", id: old.id, expectedVersion: 3 } as const;
  expect(() => planGraphOperations(saved, [{ ...remove, expectedVersion: 2 }], options)).toThrow("GRAPH_VERSION_CONFLICT");
  expect(() => planGraphOperations(saved, [{ ...remove, id: randomUUID() }], options)).toThrow("GRAPH_UNKNOWN_EDGE");
  const result = planGraphOperations(saved, [remove, edge("tmp:one", b, a, "hierarchy")], options);
  expect(result.delta[0]).toEqual({ entity: "edge", before: old, after: null });
  expect(result.inverse[1]).toEqual({ entity: "edge", before: null, after: old });
});
