import type { EdgeRelation, GraphEdge } from "./graph";
import type { GraphOperation } from "./graph-operations";
import {
  claimGraphId, GraphPlanningError, planGraphNodes, requireActiveNode, resolveGraphReference,
  type NodeDelta, type NodePlanOptions, type NodePlanningState, type PlannedNode,
} from "./node-planner";

interface EdgeDelta {
  entity: "edge";
  before: GraphEdge | null;
  after: GraphEdge | null;
}

export type GraphDelta = (NodeDelta & { entity: "node" }) | EdgeDelta;
export interface GraphPlanningState extends NodePlanningState {
  edges: readonly GraphEdge[];
}

export interface GraphPlanOptions extends NodePlanOptions {
  // Supplied only by a trusted caller after confirmation of this exact plan.
  archiveTime?: string;
}

function endpoints(source: string, target: string, relation: EdgeRelation): [string, string] {
  return (relation === "related" || relation === "contradicts") && target < source
    ? [target, source] : [source, target];
}

function hasHierarchyPath(edges: Iterable<GraphEdge>, start: string, end: string): boolean {
  const children = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.relation !== "hierarchy") continue;
    const existing = children.get(edge.sourceId);
    if (existing) existing.push(edge.targetId);
    else children.set(edge.sourceId, [edge.targetId]);
  }

  const pending = [start];
  const visited = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (id === end) return true;
    if (visited.has(id)) continue;
    visited.add(id);
    for (const child of children.get(id) ?? []) pending.push(child);
  }
  return false;
}

function duplicateLink(edges: Iterable<GraphEdge>, sourceId: string, targetId: string, relation: EdgeRelation): boolean {
  for (const edge of edges) {
    if (edge.relation !== relation) continue;
    const [source, target] = endpoints(edge.sourceId, edge.targetId, relation);
    if (source === sourceId && target === targetId) return true;
  }
  return false;
}

function nextVersion(version: number): number {
  if (version >= Number.MAX_SAFE_INTEGER) throw new GraphPlanningError("GRAPH_VERSION_CONFLICT");
  return version + 1;
}

type ArchiveOperation = Extract<GraphOperation, { type: "archive_node" | "merge_nodes" }>;

function planArchive(
  operation: ArchiveOperation, nodes: Map<string, PlannedNode>, edges: Map<string, GraphEdge>, options: GraphPlanOptions,
): GraphDelta[] {
  if (!options.archiveTime) throw new GraphPlanningError("GRAPH_CONFIRMATION_REQUIRED");
  const merge = operation.type === "merge_nodes";
  if (merge && operation.sourceId === operation.targetId) throw new GraphPlanningError("GRAPH_SELF_MERGE");
  const source = merge
    ? requireActiveNode(nodes, operation.sourceId, operation.expectedVersions.source)
    : requireActiveNode(nodes, operation.id, operation.expectedVersion);
  if (source.kind === "decision" && !options.allowDecisionChange) {
    throw new GraphPlanningError("GRAPH_CONFIRMATION_REQUIRED");
  }
  const target = merge ? requireActiveNode(nodes, operation.targetId, operation.expectedVersions.target) : null;
  const changes: GraphDelta[] = [];
  const incident = [...edges.values()].filter(({ sourceId, targetId }) => sourceId === source.id || targetId === source.id);
  for (const edge of incident) edges.delete(edge.id);
  for (const before of incident) {
    let after: GraphEdge | null = null;
    if (target) {
      const [sourceId, targetId] = endpoints(
        before.sourceId === source.id ? target.id : before.sourceId,
        before.targetId === source.id ? target.id : before.targetId,
        before.relation,
      );
      if (sourceId !== targetId && !duplicateLink(edges.values(), sourceId, targetId, before.relation)) {
        if (before.relation === "hierarchy" && hasHierarchyPath(edges.values(), targetId, sourceId)) {
          throw new GraphPlanningError("GRAPH_HIERARCHY_CYCLE");
        }
        after = { ...before, sourceId, targetId, version: nextVersion(before.version) };
        edges.set(after.id, after);
      }
    }
    changes.push({ entity: "edge", before, after });
  }

  if (target) {
    const sourceIds = new Set(target.sources.map(({ messageId }) => messageId));
    const addedSources = source.sources.filter(({ messageId }) => !sourceIds.has(messageId));
    if (addedSources.length) {
      const after = { ...target, version: nextVersion(target.version), sources: [...target.sources, ...addedSources] };
      nodes.set(target.id, after);
      changes.push({ entity: "node", before: target, after });
    }
  }
  const archived: PlannedNode = { ...source, status: "archived", archivedAt: options.archiveTime, version: nextVersion(source.version) };
  nodes.set(source.id, archived);
  changes.push({ entity: "node", before: source, after: archived });
  return changes;
}

export function planGraphOperations(state: GraphPlanningState, operations: readonly GraphOperation[], options: GraphPlanOptions) {
  const nodes = new Map(state.nodes.map((node) => [node.id, node]));
  const edges = new Map(state.edges.map((edge) => [edge.id, edge]));
  if (edges.size !== state.edges.length || nodes.size !== state.nodes.length ||
      state.nodes.some((node) => node.projectId !== state.projectId || node.sources.some((source) => source.projectId !== state.projectId)) ||
      state.edges.some((edge) => edge.projectId !== state.projectId || !nodes.has(edge.sourceId) || !nodes.has(edge.targetId))) {
    throw new GraphPlanningError("GRAPH_INVALID_STATE");
  }

  const occupied = new Set([...nodes.keys(), ...edges.keys()]);
  const temporaryIds = new Map<string, string>();
  const delta: GraphDelta[] = [];

  for (const operation of operations) {
    if (operation.type === "create_edge") {
      const { relation, rationale, tempId } = operation;
      const [sourceId, targetId] = endpoints(
        resolveGraphReference(operation.source, temporaryIds), resolveGraphReference(operation.target, temporaryIds), relation,
      );
      if (sourceId === targetId) throw new GraphPlanningError("GRAPH_SELF_EDGE");
      for (const id of [sourceId, targetId]) {
        const node = nodes.get(id);
        if (!node || node.status === "archived" || node.archivedAt !== null) {
          throw new GraphPlanningError("GRAPH_UNKNOWN_NODE");
        }
      }
      if (duplicateLink(edges.values(), sourceId, targetId, relation)) throw new GraphPlanningError("GRAPH_DUPLICATE_EDGE");
      if (relation === "hierarchy" && hasHierarchyPath(edges.values(), targetId, sourceId)) {
        throw new GraphPlanningError("GRAPH_HIERARCHY_CYCLE");
      }
      const id = claimGraphId(tempId, options.allocations, temporaryIds, occupied);
      const after = { id, projectId: state.projectId, sourceId, targetId, relation, rationale, version: 1 };
      edges.set(id, after);
      delta.push({ entity: "edge", before: null, after });
    } else if (operation.type === "remove_edge") {
      const before = edges.get(operation.id);
      if (!before) throw new GraphPlanningError("GRAPH_UNKNOWN_EDGE");
      if (before.version !== operation.expectedVersion) throw new GraphPlanningError("GRAPH_VERSION_CONFLICT");
      edges.delete(before.id);
      delta.push({ entity: "edge", before, after: null });
    } else if (operation.type === "archive_node" || operation.type === "merge_nodes") {
      delta.push(...planArchive(operation, nodes, edges, options));
    } else {
      const planned = planGraphNodes({ ...state, nodes: [...nodes.values()] }, [operation], options);
      for (const temporary of planned.temporaryIds.keys()) {
        claimGraphId(temporary, options.allocations, temporaryIds, occupied);
      }
      for (const change of planned.delta) {
        if (change.after) nodes.set(change.after.id, change.after);
        delta.push({ entity: "node", ...change });
      }
    }
  }

  const inverse = [...delta].reverse().map((change): GraphDelta => change.entity === "node"
    ? { entity: "node", before: change.after, after: change.before }
    : { entity: "edge", before: change.after, after: change.before });
  return { delta, inverse, temporaryIds };
}
