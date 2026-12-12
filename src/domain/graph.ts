export const nodeKinds = ["topic", "question", "idea", "fact", "decision", "risk", "task"] as const;
export const nodeStatuses = ["proposed", "active", "confirmed", "superseded", "archived"] as const;
export const edgeRelations = ["hierarchy", "related", "depends_on", "supports", "contradicts", "refines", "supersedes"] as const;

export type NodeKind = (typeof nodeKinds)[number];
export type NodeStatus = (typeof nodeStatuses)[number];
export type EdgeRelation = (typeof edgeRelations)[number];

export interface Project {
  id: string;
  ownerId: string;
  title: string;
  graphRevision: number;
  archivedAt: string | null;
}

export interface GraphNode {
  id: string;
  projectId: string;
  title: string;
  summary: string;
  kind: NodeKind;
  status: NodeStatus;
  verification: "unverified" | "verified" | null;
  position: { x: number; y: number };
  pinned: boolean;
  version: number;
}

export interface GraphEdge {
  id: string;
  projectId: string;
  sourceId: string;
  targetId: string;
  relation: EdgeRelation;
  rationale: string;
  version: number;
}

export interface GraphSnapshot {
  project: Project;
  nodes: GraphNode[];
  edges: GraphEdge[];
}
