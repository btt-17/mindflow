import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { graphId, graphOperationsRequest } from "../../domain/graph-operations";
import { GraphPlanningError, type GraphPlanningCode } from "../../domain/node-planner";
import { withLocalApi } from "./api";
import { readLocalOwner } from "./database.mjs";
import { commitLocalGraphHistory, commitLocalGraphOperations, previewLocalGraphOperations } from "./graph-commit";
import { readLocalProject } from "./projects";
import { readLocalJson } from "./read-json";
import { localJson } from "./session";

export interface GraphRouteContext {
  params: Promise<{ id: string }>;
}

const graphStatus: Record<GraphPlanningCode, number> = {
  GRAPH_INVALID_STATE: 500,
  GRAPH_UNKNOWN_NODE: 404,
  GRAPH_UNKNOWN_EDGE: 404,
  GRAPH_PROJECT_NOT_FOUND: 404,
  GRAPH_VERSION_CONFLICT: 409,
  GRAPH_REVISION_CONFLICT: 409,
  GRAPH_REQUEST_CONFLICT: 409,
  GRAPH_CONFIRMATION_REQUIRED: 409,
  GRAPH_CONFIRMATION_INVALID: 409,
  GRAPH_DUPLICATE_EDGE: 409,
  GRAPH_INVALID_TEMP_ID: 400,
  GRAPH_INVALID_SOURCE: 400,
  GRAPH_ARCHIVE_REQUIRED: 400,
  GRAPH_UNSUPPORTED_OPERATION: 400,
  GRAPH_SELF_EDGE: 400,
  GRAPH_HIERARCHY_CYCLE: 400,
  GRAPH_SELF_MERGE: 400,
  GRAPH_INVALID_REQUEST: 400,
};

function withLocalGraphApi(
  request: Request, { params }: GraphRouteContext, handler: (db: DatabaseSync, projectId: string) => Promise<Response>,
) {
  return withLocalApi(request, async (database) => {
    const { id } = await params;
    if (!graphId.safeParse(id).success) return localJson({ error: "INVALID_PROJECT_ID" }, 400);
    try {
      return await handler(database, id);
    } catch (error) {
      if (!(error instanceof GraphPlanningError)) throw error;
      const status = graphStatus[error.code];
      return localJson({ error: status === 500 ? "LOCAL_INTERNAL_ERROR" : error.code }, status);
    }
  });
}

const operationsBody = graphOperationsRequest.extend({ confirmationToken: z.string().max(128).optional() });
const graphBodyLimit = 1024 * 1024;

export function localGraphOperation(request: Request, context: GraphRouteContext, operation: "commit" | "preview" | "undo" | "redo") {
  return withLocalGraphApi(request, context, async (database, projectId) => {
    if (operation === "undo" || operation === "redo") {
      const input = await readLocalJson(request, 1024);
      return localJson(commitLocalGraphHistory(database, projectId, operation, input));
    }
    const input = await readLocalJson(request, graphBodyLimit);
    if (operation === "preview") return localJson(previewLocalGraphOperations(database, projectId, input));

    const parsed = operationsBody.safeParse(input);
    if (!parsed.success) return localJson({ error: "GRAPH_INVALID_REQUEST" }, 400);
    const { confirmationToken, ...body } = parsed.data;
    return localJson(commitLocalGraphOperations(database, projectId, body, confirmationToken));
  });
}

const cursor = z.string().regex(/^[1-9]\d{0,15}$/).transform(Number).pipe(z.int().positive()).nullable();
const eventSummary = z.object({
  id: graphId,
  revision: z.int().positive(),
  createdAt: z.string(),
  actorType: z.enum(["user", "agent"]),
  action: z.enum(["edit", "undo", "redo"]),
  operationCount: z.int().nonnegative(),
});

export function localGraphEvents(request: Request, context: GraphRouteContext) {
  return withLocalGraphApi(request, context, async (database, projectId) => {
    const before = cursor.safeParse(new URL(request.url).searchParams.get("before"));
    if (!before.success) return localJson({ error: "GRAPH_INVALID_REQUEST" }, 400);
    if (!readLocalProject(database, readLocalOwner(database), projectId)) {
      return localJson({ error: "GRAPH_PROJECT_NOT_FOUND" }, 404);
    }
    const page = database.prepare(`
      SELECT e.id, e.revision, e.created_at AS createdAt, e.actor_type AS actorType,
        coalesce(h.action, 'edit') AS action, json_array_length(e.operations) AS operationCount
      FROM graph_events e LEFT JOIN graph_history h ON h.project_id = e.project_id AND h.event_id = e.id
      WHERE e.project_id = ? AND (? IS NULL OR e.revision < ?)
      ORDER BY e.revision DESC LIMIT 51
    `).all(projectId, before.data, before.data).map((row) => eventSummary.parse(row));
    const events = page.slice(0, 50);
    return localJson({ events, nextBefore: page.length > 50 ? events.at(-1)?.revision : null });
  });
}
