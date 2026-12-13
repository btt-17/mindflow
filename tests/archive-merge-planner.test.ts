import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { EdgeRelation, GraphEdge } from "../src/domain/graph";
import { planGraphOperations, type GraphPlanningState } from "../src/domain/graph-planner";
import type { PlannedNode } from "../src/domain/node-planner";

const archiveTime = "2026-12-13T00:00:00Z";

function fixture() {
  const projectId = randomUUID();
  const [sourceId, targetId, third] = [randomUUID(), randomUUID(), randomUUID()].sort();
  const provenance = { projectId, messageId: randomUUID(), excerpt: "Evidence", sourceType: "user" as const };
  const nodes: PlannedNode[] = [sourceId, targetId, third].map((id, index) => ({
    id, projectId, title: `Topic ${index}`, summary: "", status: "active", kind: "topic", verification: null,
    position: { x: index, y: index + 1 }, pinned: index < 2, version: 2, archivedAt: null,
    sources: index === 0 ? [provenance] : [],
  }));
  const [source, target] = nodes;
  const state: GraphPlanningState = { projectId, nodes, edges: [], sourceMessages: new Map() };
  const options = { allocations: new Map(), archiveTime };
  const merge = { type: "merge_nodes", sourceId, targetId, expectedVersions: { source: 2, target: 2 } } as const;
  const makeEdge = (sourceId: string, targetId: string, relation: EdgeRelation): GraphEdge => ({
    id: randomUUID(), projectId, sourceId, targetId, relation, rationale: "Fixture", version: 3,
  });
  return { state, source, target, third, options, merge, makeEdge };
}

it("only archives after confirmation and keeps the original row, pin and provenance", () => {
  const { state, source, target, options, makeEdge } = fixture();
  const link = makeEdge(source.id, target.id, "related");
  const original = { ...state, edges: [link] };
  const operation = { type: "archive_node", id: source.id, expectedVersion: 2 } as const;
  expect(() => planGraphOperations(original, [operation], { allocations: new Map() })).toThrow("GRAPH_CONFIRMATION_REQUIRED");
  const result = planGraphOperations(original, [operation], options);
  const archived = { ...source, status: "archived", archivedAt: archiveTime, version: 3 };
  expect(result.delta).toEqual([
    { entity: "edge", before: link, after: null },
    { entity: "node", before: source, after: archived },
  ]);
  expect(result.inverse).toEqual([
    { entity: "node", before: archived, after: source },
    { entity: "edge", before: null, after: link },
  ]);
  const decisionState: GraphPlanningState = { ...original, nodes: [{ ...source, kind: "decision" }, ...state.nodes.slice(1)] };
  expect(() => planGraphOperations(decisionState, [operation], options)).toThrow("GRAPH_CONFIRMATION_REQUIRED");
  expect(planGraphOperations(decisionState, [operation], { ...options, allowDecisionChange: true }).delta).toHaveLength(2);
});

it("merges into a stable target with source evidence, deduped edges and an exact inverse", () => {
  const { state, source, target, third, options, merge, makeEdge } = fixture();
  const existing = makeEdge(target.id, third, "related");
  const duplicate = makeEdge(third, source.id, "related");
  const directed = makeEdge(third, source.id, "depends_on");
  const self = makeEdge(source.id, target.id, "hierarchy");
  const symmetric = makeEdge(third, source.id, "contradicts");
  const original = { ...state, edges: [existing, duplicate, directed, self, symmetric] };
  const input = structuredClone(original);
  const result = planGraphOperations(original, [merge, {
    type: "move_node", id: target.id, expectedVersion: 3, ...target.position, pinned: true,
  }], options);
  expect(result.delta).toEqual([
    { entity: "edge", before: duplicate, after: null },
    { entity: "edge", before: directed, after: { ...directed, targetId: target.id, version: 4 } },
    { entity: "edge", before: self, after: null },
    { entity: "edge", before: symmetric, after: { ...symmetric, sourceId: target.id, targetId: third, version: 4 } },
    { entity: "node", before: target, after: { ...target, sources: source.sources, version: 3 } },
    { entity: "node", before: source, after: { ...source, status: "archived", archivedAt: archiveTime, version: 3 } },
  ]);
  expect(result.inverse).toEqual([...result.delta].reverse().map((change) => ({
    ...change, before: change.after, after: change.before,
  })));
  expect(original).toEqual(input);
});

it("rejects a merge creating a hierarchy cycle without changing input after earlier planned edits", () => {
  const { state, source, target, third, options, merge, makeEdge } = fixture();
  const original = { ...state, edges: [
    makeEdge(source.id, third, "hierarchy"), makeEdge(third, target.id, "hierarchy"),
  ] };
  const input = structuredClone(original);
  expect(() => planGraphOperations(original, [
    { type: "move_node", id: third, expectedVersion: 2, x: 9, y: 9, pinned: false }, merge,
  ], options)).toThrow("GRAPH_HIERARCHY_CYCLE");
  expect(original).toEqual(input);
  expect(() => planGraphOperations(original, [{ ...merge, targetId: source.id }], options)).toThrow("GRAPH_SELF_MERGE");
  expect(() => planGraphOperations(original, [{ ...merge, expectedVersions: { source: 2, target: 1 } }], options))
    .toThrow("GRAPH_VERSION_CONFLICT");
});
