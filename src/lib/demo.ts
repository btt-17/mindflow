import type { EdgeRelation, GraphNode, GraphSnapshot, NodeKind } from "@/domain/graph";
import type { Dictionary } from "./i18n";

const projectId = "demo";
const definitions = {
  goal: ["topic", 0, 142],
  ux: ["idea", 260, 0],
  data: ["topic", 260, 142],
  budget: ["task", 260, 284],
  coverage: ["risk", 520, 0],
} satisfies Record<keyof Dictionary["topics"], [NodeKind, number, number]>;
const connections: [string, string, EdgeRelation][] = [
  ["goal", "ux", "hierarchy"],
  ["goal", "data", "hierarchy"],
  ["goal", "budget", "hierarchy"],
  ["ux", "coverage", "hierarchy"],
  ["ux", "data", "depends_on"],
  ["budget", "data", "depends_on"],
];

export function demoGraph(dictionary: Dictionary): GraphSnapshot {
  const nodes: GraphNode[] = (Object.keys(definitions) as (keyof typeof definitions)[]).map((id) => {
    const [kind, x, y] = definitions[id];
    const [title, summary] = dictionary.topics[id];
    return {
      id, projectId, title, summary, kind,
      status: kind === "risk" ? "proposed" : "active",
      position: { x, y }, pinned: false, version: 1, verification: null,
    };
  });

  return {
    project: { id: projectId, ownerId: "demo", title: dictionary.project, graphRevision: 0, archivedAt: null },
    nodes,
    edges: connections.map(([sourceId, targetId, relation]) => ({
      id: `${sourceId}-${targetId}`, projectId, sourceId, targetId, relation, rationale: "", version: 1,
    })),
  };
}
