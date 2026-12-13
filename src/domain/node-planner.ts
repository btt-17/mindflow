import type { GraphNode } from "./graph";
import { graphId, type GraphOperation } from "./graph-operations";

export interface NodeSource {
  projectId: string;
  messageId: string;
  excerpt: string;
  sourceType: "user" | "assistant";
}

export interface PlannedNode extends GraphNode {
  sources: readonly NodeSource[];
  archivedAt: string | null;
}

export interface NodeDelta {
  before: PlannedNode | null;
  after: PlannedNode | null;
}

export type GraphPlanningCode =
  | "GRAPH_INVALID_STATE" | "GRAPH_UNKNOWN_NODE" | "GRAPH_VERSION_CONFLICT"
  | "GRAPH_INVALID_TEMP_ID" | "GRAPH_INVALID_SOURCE" | "GRAPH_CONFIRMATION_REQUIRED"
  | "GRAPH_ARCHIVE_REQUIRED" | "GRAPH_UNSUPPORTED_OPERATION"
  | "GRAPH_UNKNOWN_EDGE" | "GRAPH_SELF_EDGE" | "GRAPH_DUPLICATE_EDGE" | "GRAPH_HIERARCHY_CYCLE"
  | "GRAPH_SELF_MERGE"
  | "GRAPH_CONFIRMATION_INVALID"
  | "GRAPH_INVALID_REQUEST" | "GRAPH_PROJECT_NOT_FOUND" | "GRAPH_REVISION_CONFLICT" | "GRAPH_REQUEST_CONFLICT";

export class GraphPlanningError extends Error {
  constructor(readonly code: GraphPlanningCode) {
    super(code);
  }
}

export function claimGraphId(
  temporary: string,
  allocations: ReadonlyMap<string, string>,
  claimed: Map<string, string>,
  occupied: ReadonlySet<string>,
): string {
  const id = allocations.get(temporary);
  if (!id || !graphId.safeParse(id).success || claimed.has(temporary) ||
      occupied.has(id) || [...claimed.values()].includes(id)) {
    throw new GraphPlanningError("GRAPH_INVALID_TEMP_ID");
  }
  claimed.set(temporary, id);
  return id;
}

export function resolveGraphReference(reference: string, claimed: ReadonlyMap<string, string>): string {
  if (!reference.startsWith("tmp:")) return reference;
  const id = claimed.get(reference);
  if (!id) throw new GraphPlanningError("GRAPH_INVALID_TEMP_ID");
  return id;
}

export interface NodePlanningState {
  projectId: string;
  nodes: readonly PlannedNode[];
  sourceMessages: ReadonlyMap<string, NodeSource>;
}

export interface NodePlanOptions {
  allocations: ReadonlyMap<string, string>;
  // Set only after the trusted caller verifies explicit user confirmation.
  allowDecisionChange?: boolean;
}

function addSources(state: NodePlanningState, existing: readonly NodeSource[], ids: readonly string[] = []) {
  const sources = new Map(existing.map((source) => [source.messageId, source]));
  for (const id of ids) {
    const source = state.sourceMessages.get(id);
    if (!source || source.projectId !== state.projectId || source.messageId !== id) {
      throw new GraphPlanningError("GRAPH_INVALID_SOURCE");
    }
    if (!sources.has(id)) sources.set(id, { ...source });
  }
  return [...sources.values()];
}

export function requireActiveNode(nodes: ReadonlyMap<string, PlannedNode>, id: string, version: number) {
  const node = nodes.get(id);
  if (!node || node.status === "archived" || node.archivedAt !== null) throw new GraphPlanningError("GRAPH_UNKNOWN_NODE");
  if (node.version !== version) throw new GraphPlanningError("GRAPH_VERSION_CONFLICT");
  return node;
}

export function planGraphNodes(state: NodePlanningState, operations: readonly GraphOperation[], options: NodePlanOptions) {
  const nodes = new Map(state.nodes.map((node) => [node.id, node]));
  if (nodes.size !== state.nodes.length || state.nodes.some((node) => node.projectId !== state.projectId ||
      node.sources.some((source) => source.projectId !== state.projectId))) {
    throw new GraphPlanningError("GRAPH_INVALID_STATE");
  }

  const occupied = new Set(nodes.keys());
  const temporaryIds = new Map<string, string>();
  const delta: NodeDelta[] = [];
  for (const operation of operations) {
    if (operation.type === "create_node") {
      const { tempId, title, summary, status, kind, sourceMessageIds } = operation;
      if (status === "archived") throw new GraphPlanningError("GRAPH_ARCHIVE_REQUIRED");
      if (kind === "decision" && status === "confirmed" && !options.allowDecisionChange) {
        throw new GraphPlanningError("GRAPH_CONFIRMATION_REQUIRED");
      }
      const id = claimGraphId(tempId, options.allocations, temporaryIds, occupied);
      const after: PlannedNode = {
        id, projectId: state.projectId, title, summary, status, kind, archivedAt: null,
        verification: kind === "fact" ? "unverified" : null, position: { x: 0, y: 0 },
        pinned: false, version: 1, sources: addSources(state, [], sourceMessageIds),
      };
      nodes.set(id, after);
      delta.push({ before: null, after });
      continue;
    }

    if (operation.type !== "update_node" && operation.type !== "move_node") {
      throw new GraphPlanningError("GRAPH_UNSUPPORTED_OPERATION");
    }
    const before = requireActiveNode(nodes, operation.id, operation.expectedVersion);
    let after: PlannedNode;
    if (operation.type === "update_node") {
      const { fields, sourceMessageIds } = operation;
      const changes = Object.entries(fields).filter(([key, value]) =>
        value !== undefined && before[key as keyof PlannedNode] !== value);
      if (fields.status === "archived") throw new GraphPlanningError("GRAPH_ARCHIVE_REQUIRED");
      const wasConfirmed = before.kind === "decision" && before.status === "confirmed";
      const nextKind = fields.kind ?? before.kind;
      const nextStatus = fields.status ?? before.status;
      const decisionTransition = (before.kind === "decision" || nextKind === "decision") &&
        (nextKind !== before.kind || nextStatus !== before.status);
      if (changes.length && (wasConfirmed || decisionTransition) && !options.allowDecisionChange) {
        throw new GraphPlanningError("GRAPH_CONFIRMATION_REQUIRED");
      }
      const sources = addSources(state, before.sources, sourceMessageIds);
      if (!changes.length && sources.length === before.sources.length) continue;
      after = { ...before, ...Object.fromEntries(changes), sources };
      if (after.kind === "fact" && after.verification === "verified" && !sources.length) {
        throw new GraphPlanningError("GRAPH_INVALID_SOURCE");
      }
    } else {
      const { x, y, pinned } = operation;
      if (before.position.x === x && before.position.y === y && before.pinned === pinned) continue;
      after = { ...before, position: { x, y }, pinned };
    }
    if (before.version >= Number.MAX_SAFE_INTEGER) throw new GraphPlanningError("GRAPH_VERSION_CONFLICT");
    after.version += 1;
    nodes.set(after.id, after);
    delta.push({ before, after });
  }

  const inverse = [...delta].reverse().map(({ before, after }) => ({ before: after, after: before }));
  return { delta, inverse, temporaryIds };
}
