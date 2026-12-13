import type { EdgeRelation, GraphEdge } from "./graph";
import type { GraphOperation } from "./graph-operations";
import {
  claimGraphId, GraphPlanningError, planGraphNodes, resolveGraphReference,
  type NodeDelta, type NodePlanOptions, type NodePlanningState,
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

export function planGraphOperations(state: GraphPlanningState, operations: readonly GraphOperation[], options: NodePlanOptions) {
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
      for (const edge of edges.values()) {
        if (edge.relation !== relation) continue;
        const [source, target] = endpoints(edge.sourceId, edge.targetId, relation);
        if (source === sourceId && target === targetId) throw new GraphPlanningError("GRAPH_DUPLICATE_EDGE");
      }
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
