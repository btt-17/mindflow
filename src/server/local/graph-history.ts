import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { edgeRelations, nodeKinds, nodeStatuses } from "../../domain/graph";
import { graphId } from "../../domain/graph-operations";
import type { GraphDelta } from "../../domain/graph-planner";
import { GraphPlanningError } from "../../domain/node-planner";

export type HistoryAction = "undo" | "redo";
const actionSchema = z.enum(["undo", "redo"]);
const identity = { id: graphId, projectId: graphId, version: z.int().positive() };
const node = z.strictObject({
  ...identity, title: z.string(), summary: z.string(), kind: z.enum(nodeKinds), status: z.enum(nodeStatuses),
  verification: z.enum(["verified", "unverified"]).nullable(),
  position: z.strictObject({ x: z.number(), y: z.number() }), pinned: z.boolean(), archivedAt: z.string().nullable(),
  sources: z.array(z.strictObject({
    projectId: graphId, messageId: graphId, excerpt: z.string(), sourceType: z.enum(["user", "assistant"]),
  })),
});
const edge = z.strictObject({
  ...identity, sourceId: graphId, targetId: graphId, relation: z.enum(edgeRelations), rationale: z.string(),
});
const changes = z.array(z.discriminatedUnion("entity", [
  z.strictObject({ entity: z.literal("node"), before: node.nullable(), after: node.nullable() }),
  z.strictObject({ entity: z.literal("edge"), before: edge.nullable(), after: edge.nullable() }),
]));
const step = z.object({ id: graphId, action: actionSchema.nullable(), target: graphId.nullable() });
const event = z.object({ operations: z.string(), inverse: z.string() });

export function planLocalGraphHistory(database: DatabaseSync, projectId: string, action: HistoryAction): {
  delta: GraphDelta[];
  inverse: GraphDelta[];
  history?: { action: HistoryAction; targetEventId: string };
} {
  const active: string[] = [];
  const undone: string[] = [];
  for (const row of database.prepare(`
    SELECT e.id, h.action, h.target_event_id AS target FROM graph_events e
    LEFT JOIN graph_history h ON h.project_id = e.project_id AND h.event_id = e.id
    WHERE e.project_id = ? ORDER BY e.revision
  `).iterate(projectId)) {
    const item = step.parse(row);
    if (item.action === null) {
      active.push(item.id);
      undone.length = 0;
    } else {
      const [from, to] = item.action === "undo" ? [active, undone] : [undone, active];
      if (!item.target || from.pop() !== item.target) throw new GraphPlanningError("GRAPH_INVALID_STATE");
      to.push(item.target);
    }
  }

  const targetEventId = (action === "undo" ? active : undone).at(-1);
  if (!targetEventId) return { delta: [], inverse: [] };
  const row = event.parse(database.prepare("SELECT operations, inverse FROM graph_events WHERE project_id = ? AND id = ?")
    .get(projectId, targetEventId));
  const forward = changes.parse(JSON.parse(row.operations));
  const backward = changes.parse(JSON.parse(row.inverse));
  const expectedInverse = [...forward].reverse().map(({ entity, before, after }) => ({ entity, before: after, after: before }));
  if (!forward.length || !isDeepStrictEqual(backward, expectedInverse)) {
    throw new GraphPlanningError("GRAPH_INVALID_STATE");
  }
  return {
    delta: action === "undo" ? backward : forward,
    inverse: action === "undo" ? forward : backward,
    history: { action, targetEventId },
  };
}
