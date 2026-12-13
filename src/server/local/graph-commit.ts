import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Project } from "../../domain/graph";
import { graphId, graphOperationsRequest, type GraphOperationsRequest } from "../../domain/graph-operations";
import { planGraphOperations, type GraphDelta } from "../../domain/graph-planner";
import { GraphPlanningError } from "../../domain/node-planner";
import { readLocalOwner } from "./database.mjs";
import { readLocalGraphState, writeLocalGraphDelta } from "./graph-writer";
import { planLocalGraphHistory, type HistoryAction } from "./graph-history";
import { readLocalProject } from "./projects";

const receiptRow = z.object({
  requestHash: z.string(), revision: z.int().nonnegative(), eventId: graphId.nullable(), temporaryIds: z.string(),
});
const idMap = z.record(z.string(), graphId);

function fingerprint(request: unknown): string {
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

function readRequest(projectId: string, input: unknown) {
  const parsed = graphOperationsRequest.safeParse(input);
  if (!graphId.safeParse(projectId).success || !parsed.success) throw new GraphPlanningError("GRAPH_INVALID_REQUEST");
  return parsed.data;
}

function checkRevision(project: Project, request: { baseRevision: number }) {
  if (project.archivedAt !== null) throw new GraphPlanningError("GRAPH_PROJECT_NOT_FOUND");
  if (project.graphRevision !== request.baseRevision) throw new GraphPlanningError("GRAPH_REVISION_CONFLICT");
}

const ttl = 5 * 60 * 1000;
const globals = globalThis as typeof globalThis & { mindflowGraphConfirmationKey?: Buffer };
const signingKey = globals.mindflowGraphConfirmationKey ??= randomBytes(32);

function sign(project: Project, request: GraphOperationsRequest, hash: string, expiresAt: number) {
  const payload = JSON.stringify([project.ownerId, project.id, request.baseRevision, request.requestId, hash, expiresAt]);
  return createHmac("sha256", signingKey).update(payload).digest("base64url");
}

function verify(token: string, project: Project, request: GraphOperationsRequest, hash: string) {
  const parts = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(token);
  const expiresAt = Number(parts?.[1]);
  if (!parts || expiresAt <= Date.now() || !timingSafeEqual(Buffer.from(parts[2]), Buffer.from(sign(project, request, hash, expiresAt)))) {
    throw new GraphPlanningError("GRAPH_CONFIRMATION_INVALID");
  }
}

function planRequest(database: DatabaseSync, projectId: string, { operations }: GraphOperationsRequest, confirmed: boolean) {
  if (!confirmed && operations.some(({ type }) => type === "remove_edge" || type === "merge_nodes" || type === "archive_node")) {
    throw new GraphPlanningError("GRAPH_CONFIRMATION_REQUIRED");
  }
  const sourceIds = operations.flatMap((operation) => "sourceMessageIds" in operation ? operation.sourceMessageIds ?? [] : []);
  const loaded = readLocalGraphState(database, projectId, sourceIds);
  if (!loaded) throw new GraphPlanningError("GRAPH_PROJECT_NOT_FOUND");
  const allocations = new Map<string, string>();
  for (const operation of operations) {
    if (operation.type === "create_node" || operation.type === "create_edge") allocations.set(operation.tempId, randomUUID());
  }
  return planGraphOperations(loaded.state, operations, {
    allocations, allowDecisionChange: confirmed, archiveTime: confirmed ? new Date().toISOString() : undefined,
  });
}

export function previewLocalGraphOperations(database: DatabaseSync, projectId: string, input: unknown) {
  const request = readRequest(projectId, input);
  database.exec("BEGIN");
  try {
    const project = readLocalProject(database, readLocalOwner(database), projectId);
    if (!project) throw new GraphPlanningError("GRAPH_PROJECT_NOT_FOUND");
    checkRevision(project, request);
    let requiresConfirmation = false;
    let plan: ReturnType<typeof planRequest>;
    try {
      plan = planRequest(database, projectId, request, false);
    } catch (error) {
      if (!(error instanceof GraphPlanningError) || error.code !== "GRAPH_CONFIRMATION_REQUIRED") throw error;
      requiresConfirmation = true;
      plan = planRequest(database, projectId, request, true);
    }
    const summary = { changedNodes: [] as string[], archivedNodes: [] as string[], createdEdges: 0, movedEdges: 0, removedEdges: 0 };
    for (const { entity, before, after } of plan.delta) {
      if (entity === "node" && after) {
        (after.status === "archived" ? summary.archivedNodes : summary.changedNodes).push(after.title);
      } else if (entity === "edge") {
        if (!after) summary.removedEdges += 1;
        else if (before) summary.movedEdges += 1;
        else summary.createdEdges += 1;
      }
    }
    const expiresAt = Date.now() + ttl;
    const confirmationToken = requiresConfirmation
      ? `${expiresAt}.${sign(project, request, fingerprint(request), expiresAt)}` : null;
    database.exec("COMMIT");
    return { revision: request.baseRevision, requiresConfirmation, confirmationToken, summary };
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

interface GraphTransition {
  delta: GraphDelta[];
  inverse: GraphDelta[];
  temporaryIds?: Record<string, string>;
  history?: { action: HistoryAction; targetEventId: string };
}

function commitGraphTransition(
  database: DatabaseSync, projectId: string, request: { requestId: string; baseRevision: number },
  hash: string, prepare: (project: Project) => GraphTransition,
): GraphCommitReceipt {
  const { requestId } = request;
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

    checkRevision(project, request);
    const plan = prepare(project);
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
      if (plan.history) {
        database.prepare(`INSERT INTO graph_history (project_id, event_id, target_event_id, action) VALUES (?, ?, ?, ?)`)
          .run(projectId, eventId, plan.history.targetEventId, plan.history.action);
      }
    }

    const temporaryIds = plan.temporaryIds ?? {};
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

export function commitLocalGraphOperations(
  database: DatabaseSync, projectId: string, input: unknown, confirmationToken?: string,
): GraphCommitReceipt {
  const request = readRequest(projectId, input);
  const hash = fingerprint(request);
  return commitGraphTransition(database, projectId, request, hash, (project) => {
    if (confirmationToken !== undefined) verify(confirmationToken, project, request, hash);
    const plan = planRequest(database, projectId, request, confirmationToken !== undefined);
    return { ...plan, temporaryIds: Object.fromEntries(plan.temporaryIds) };
  });
}

const historyRequest = z.strictObject({ requestId: graphId, baseRevision: z.int().nonnegative() });

export function commitLocalGraphHistory(
  database: DatabaseSync, projectId: string, action: HistoryAction, input: unknown,
): GraphCommitReceipt {
  const parsed = historyRequest.safeParse(input);
  if (!graphId.safeParse(projectId).success || !parsed.success || (action !== "undo" && action !== "redo")) {
    throw new GraphPlanningError("GRAPH_INVALID_REQUEST");
  }
  const request = parsed.data;
  return commitGraphTransition(database, projectId, request, fingerprint([action, request]),
    () => planLocalGraphHistory(database, projectId, action));
}
