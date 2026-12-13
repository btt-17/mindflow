import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { GraphEdge } from "../../domain/graph";
import type { GraphDelta, GraphPlanningState } from "../../domain/graph-planner";
import { GraphPlanningError, type NodeSource, type PlannedNode } from "../../domain/node-planner";
import { readLocalOwner } from "./database.mjs";
import { readLocalGraphRows, readLocalProject } from "./projects";

const sourceRow = z.object({
  projectId: z.string(), messageId: z.string(), excerpt: z.string(), sourceType: z.enum(["user", "assistant"]),
});
const attachedSourceRow = sourceRow.extend({ nodeId: z.string() });

export function readLocalGraphState(database: DatabaseSync, projectId: string, sourceIds: readonly string[]) {
  const project = readLocalProject(database, readLocalOwner(database), projectId);
  if (!project) return null;
  const { nodes, edges, archiveTimes } = readLocalGraphRows(database, projectId);
  const attached = new Map<string, NodeSource[]>();
  for (const row of database.prepare(`
    SELECT project_id AS projectId, node_id AS nodeId, message_id AS messageId, excerpt, source_type AS sourceType
    FROM node_sources WHERE project_id = ? ORDER BY node_id, message_id
  `).all(projectId)) {
    const { nodeId, ...source } = attachedSourceRow.parse(row);
    const existing = attached.get(nodeId);
    if (existing) existing.push(source);
    else attached.set(nodeId, [source]);
  }

  const ids = [...new Set(sourceIds)];
  const sourceMessages = new Map<string, NodeSource>();
  if (ids.length) {
    const placeholders = ids.map(() => "?").join(", ");
    const rows = database.prepare(`
      SELECT project_id AS projectId, id AS messageId, substr(content, 1, 2000) AS excerpt, role AS sourceType
      FROM messages WHERE project_id = ? AND status = 'completed' AND id IN (${placeholders})
    `).all(projectId, ...ids);
    for (const row of rows) {
      const source = sourceRow.parse(row);
      sourceMessages.set(source.messageId, source);
    }
  }

  const state: GraphPlanningState = {
    projectId, edges, sourceMessages,
    nodes: nodes.map((node) => ({ ...node, archivedAt: archiveTimes.get(node.id) ?? null, sources: attached.get(node.id) ?? [] })),
  };
  return { project, state };
}

function requireChanged(changes: number | bigint) {
  if (Number(changes) !== 1) throw new GraphPlanningError("GRAPH_VERSION_CONFLICT");
}

function checkSources(database: DatabaseSync, node: PlannedNode) {
  const rows = database.prepare(`
    SELECT project_id AS projectId, message_id AS messageId, excerpt, source_type AS sourceType
    FROM node_sources WHERE project_id = ? AND node_id = ?
  `).all(node.projectId, node.id).map((row) => sourceRow.parse(row));
  const expected = new Map(node.sources.map((source) => [source.messageId, source]));
  if (rows.length !== node.sources.length || rows.some(({ messageId, excerpt, sourceType }) => {
    const source = expected.get(messageId);
    return !source || source.projectId !== node.projectId || source.excerpt !== excerpt || source.sourceType !== sourceType;
  })) throw new GraphPlanningError("GRAPH_VERSION_CONFLICT");
}

function writeNode(database: DatabaseSync, projectId: string, before: PlannedNode | null, after: PlannedNode | null) {
  if (before) checkSources(database, before);
  if (!after && before) {
    requireChanged(database.prepare(`
      DELETE FROM nodes AS node WHERE project_id = ? AND id = ? AND version = ?
        AND NOT EXISTS (SELECT 1 FROM edges WHERE project_id = node.project_id AND (source_id = node.id OR target_id = node.id))
        AND NOT EXISTS (SELECT 1 FROM threads WHERE project_id = node.project_id AND scope_node_id = node.id)
    `).run(projectId, before.id, before.version).changes);
    return;
  }
  if (!after) throw new GraphPlanningError("GRAPH_INVALID_STATE");
  const fields = [
    after.title, after.summary, after.kind, after.status, after.verification, after.position.x, after.position.y,
    Number(after.pinned), after.version, after.archivedAt,
  ];
  if (before) {
    requireChanged(database.prepare(`
      UPDATE nodes SET title = ?, summary = ?, kind = ?, status = ?, verification = ?, position_x = ?, position_y = ?,
        pinned = ?, version = ?, archived_at = ? WHERE project_id = ? AND id = ? AND version = ?
    `).run(...fields, projectId, before.id, before.version).changes);
    database.prepare("DELETE FROM node_sources WHERE project_id = ? AND node_id = ?").run(projectId, after.id);
  } else {
    database.prepare(`
      INSERT INTO nodes (project_id, id, title, summary, kind, status, verification, position_x, position_y, pinned, version, archived_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(projectId, after.id, ...fields);
  }
  const addSource = database.prepare(`
    INSERT INTO node_sources (project_id, node_id, message_id, excerpt, source_type)
    SELECT project_id, ?, id, ?, role FROM messages
    WHERE project_id = ? AND id = ? AND role = ? AND status = 'completed'
  `);
  for (const source of after.sources) {
    if (source.projectId !== projectId) throw new GraphPlanningError("GRAPH_INVALID_SOURCE");
    const result = addSource.run(after.id, source.excerpt, projectId, source.messageId, source.sourceType);
    if (Number(result.changes) !== 1) throw new GraphPlanningError("GRAPH_INVALID_SOURCE");
  }
}

function writeEdge(database: DatabaseSync, projectId: string, before: GraphEdge | null, after: GraphEdge | null) {
  if (!after && before) {
    requireChanged(database.prepare("DELETE FROM edges WHERE project_id = ? AND id = ? AND version = ?")
      .run(projectId, before.id, before.version).changes);
    return;
  }
  if (!after) throw new GraphPlanningError("GRAPH_INVALID_STATE");
  const fields = [after.sourceId, after.targetId, after.relation, after.rationale, after.version];
  if (before) {
    requireChanged(database.prepare(`
      UPDATE edges SET source_id = ?, target_id = ?, relation = ?, rationale = ?, version = ?
      WHERE project_id = ? AND id = ? AND version = ?
    `).run(...fields, projectId, before.id, before.version).changes);
  } else {
    database.prepare(`
      INSERT INTO edges (project_id, id, source_id, target_id, relation, rationale, version) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(projectId, after.id, ...fields);
  }
}

/** Apply within the caller's write transaction. The caller rolls back on any failure. */
export function writeLocalGraphDelta(database: DatabaseSync, projectId: string, delta: readonly GraphDelta[]): void {
  if (!readLocalProject(database, readLocalOwner(database), projectId)) throw new GraphPlanningError("GRAPH_INVALID_STATE");
  for (const change of delta) {
    const { before, after } = change;
    if (before && before.projectId !== projectId || after && after.projectId !== projectId ||
        before && after && before.id !== after.id) {
      throw new GraphPlanningError("GRAPH_INVALID_STATE");
    }
    if (change.entity === "node") writeNode(database, projectId, change.before, change.after);
    else writeEdge(database, projectId, change.before, change.after);
  }
}
