import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { graphId, graphOperationsRequest, type GraphOperationsRequest } from "../../domain/graph-operations";
import { planGraphOperations } from "../../domain/graph-planner";
import { GraphPlanningError } from "../../domain/node-planner";
import { readLocalOwner } from "./database.mjs";
import { readLocalGraphState, writeLocalGraphDelta } from "./graph-writer";
import { readLocalProject } from "./projects";

const receiptRow = z.object({
  requestHash: z.string(), revision: z.int().nonnegative(), eventId: graphId.nullable(), temporaryIds: z.string(),
});
const idMap = z.record(z.string(), graphId);

function fingerprint(request: GraphOperationsRequest): string {
  const canonical = JSON.stringify(request, (_key, value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const input = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(input).sort().map((key) => [key, input[key]]));
  });
  return createHash("sha256").update(canonical).digest("hex");
}

export interface GraphCommitReceipt {
  revision: number;
  eventId: string | null;
  temporaryIds: Record<string, string>;
}

export function commitLocalGraphOperations(database: DatabaseSync, projectId: string, input: unknown): GraphCommitReceipt {
  const parsed = graphOperationsRequest.safeParse(input);
  if (!graphId.safeParse(projectId).success || !parsed.success) throw new GraphPlanningError("GRAPH_INVALID_REQUEST");
  const request = parsed.data;
  const { requestId, operations } = request;
  const hash = fingerprint(request);
  database.exec("BEGIN IMMEDIATE");
  try {
    const ownerId = readLocalOwner(database);
    const project = readLocalProject(database, ownerId, projectId);
    if (!project) throw new GraphPlanningError("GRAPH_PROJECT_NOT_FOUND");

    const existing = database.prepare(`
      SELECT request_hash AS requestHash, revision, event_id AS eventId, temporary_ids AS temporaryIds
      FROM graph_requests WHERE project_id = ? AND request_id = ?
    `).get(projectId, requestId);
    if (existing) {
      const row = receiptRow.parse(existing);
      if (row.requestHash !== hash) throw new GraphPlanningError("GRAPH_REQUEST_CONFLICT");
      const result = { revision: row.revision, eventId: row.eventId, temporaryIds: idMap.parse(JSON.parse(row.temporaryIds)) };
      database.exec("COMMIT");
      return result;
    }

    if (project.archivedAt !== null) throw new GraphPlanningError("GRAPH_PROJECT_NOT_FOUND");
    if (project.graphRevision !== request.baseRevision) throw new GraphPlanningError("GRAPH_REVISION_CONFLICT");
    if (operations.some(({ type }) => type === "remove_edge" || type === "merge_nodes" || type === "archive_node")) {
      throw new GraphPlanningError("GRAPH_CONFIRMATION_REQUIRED");
    }
    const sourceIds = operations.flatMap((operation) => "sourceMessageIds" in operation ? operation.sourceMessageIds ?? [] : []);
    const loaded = readLocalGraphState(database, projectId, sourceIds);
    if (!loaded) throw new GraphPlanningError("GRAPH_PROJECT_NOT_FOUND");
    const allocations = new Map<string, string>();
    for (const operation of operations) {
      if (operation.type === "create_node" || operation.type === "create_edge") {
        allocations.set(operation.tempId, randomUUID());
      }
    }

    const plan = planGraphOperations(loaded.state, operations, { allocations });
    let revision = project.graphRevision;
    let eventId: string | null = null;
    if (plan.delta.length) {
      if (revision >= Number.MAX_SAFE_INTEGER) throw new GraphPlanningError("GRAPH_REVISION_CONFLICT");
      revision += 1;
      eventId = randomUUID();
      writeLocalGraphDelta(database, projectId, plan.delta);
      const updated = database.prepare(`
        UPDATE projects SET graph_revision = ? WHERE id = ? AND owner_id = ? AND graph_revision = ?
      `).run(revision, projectId, ownerId, request.baseRevision);
      if (Number(updated.changes) !== 1) throw new GraphPlanningError("GRAPH_REVISION_CONFLICT");
      database.prepare(`
        INSERT INTO graph_events (project_id, id, revision, request_id, request_hash, actor_type, actor_user_id, operations, inverse)
        VALUES (?, ?, ?, ?, ?, 'user', ?, ?, ?)
      `).run(projectId, eventId, revision, requestId, hash, ownerId, JSON.stringify(plan.delta), JSON.stringify(plan.inverse));
    }

    const temporaryIds = Object.fromEntries(plan.temporaryIds);
    database.prepare(`
      INSERT INTO graph_requests (project_id, request_id, request_hash, revision, event_id, temporary_ids)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(projectId, requestId, hash, revision, eventId, JSON.stringify(temporaryIds));
    database.exec("COMMIT");
    return { revision, eventId, temporaryIds };
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
