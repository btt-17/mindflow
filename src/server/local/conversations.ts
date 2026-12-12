import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import {
  messageRecord, terminalTurnStatus, threadRecord, turnRecord,
  type BeginTurnInput, type ConversationRepository, type FinishTurnInput, type Thread,
} from "../../domain/conversations";
import { readLocalOwner } from "./database.mjs";

const ownedProject = "(SELECT id FROM projects WHERE id = ? AND owner_id = ?)";
const threadColumns = "id, project_id AS projectId, scope_node_id AS scopeNodeId, title, created_at AS createdAt";
const turnColumns = `id, project_id AS projectId, thread_id AS threadId, request_id AS requestId, status,
  base_revision AS baseRevision, context_manifest AS contextManifest, error_code AS errorCode, created_at AS createdAt`;

function decodeTurn(row: Record<string, SQLOutputValue> | undefined) {
  return turnRecord.parse({
    ...row,
    contextManifest: typeof row?.contextManifest === "string" ? JSON.parse(row.contextManifest) : null,
  });
}

export class LocalConversationRepository implements ConversationRepository {
  private readonly ownerId: string;

  constructor(private readonly database: DatabaseSync) {
    this.ownerId = readLocalOwner(database);
  }

  async createThread({ projectId, title, scopeNodeId }: Pick<Thread, "projectId" | "title" | "scopeNodeId">) {
    const row = this.database.prepare(`
      INSERT INTO threads (id, project_id, scope_node_id, title)
      SELECT ?, id, ?, ? FROM projects WHERE id = ? AND owner_id = ?
      RETURNING ${threadColumns}
    `).get(randomUUID(), scopeNodeId, title.trim(), projectId, this.ownerId);
    return row ? threadRecord.parse(row) : null;
  }

  async listThreads(projectId: string) {
    return this.database.prepare(`
      SELECT ${threadColumns} FROM threads WHERE project_id = ${ownedProject} ORDER BY created_at, rowid
    `).all(projectId, this.ownerId).map((row) => threadRecord.parse(row));
  }

  async listMessages(projectId: string, threadId: string) {
    return this.database.prepare(`
      SELECT id, project_id AS projectId, thread_id AS threadId, client_request_id AS requestId,
        role, content, status, model, created_at AS createdAt
      FROM messages WHERE project_id = ${ownedProject} AND thread_id = ? ORDER BY created_at, rowid
    `).all(projectId, this.ownerId, threadId).map((row) => messageRecord.parse(row));
  }

  async readTurn(projectId: string, requestId: string) {
    return this.findTurn(projectId, requestId);
  }

  async beginTurn(input: BeginTurnInput) {
    return this.transaction(() => {
      const { projectId, threadId, requestId, content, baseRevision, contextManifest } = input;
      const existing = this.findTurn(projectId, requestId);
      if (existing) {
        const user = this.database.prepare(`
          SELECT content FROM messages WHERE project_id = ? AND client_request_id = ? AND role = 'user'
        `).get(projectId, requestId);
        if (existing.threadId !== threadId || user?.content !== content) {
          throw new Error("Request ID already belongs to a different turn.");
        }
        return { turn: existing, started: false };
      }

      const row = this.database.prepare(`
        INSERT INTO turns (id, project_id, thread_id, request_id, status, base_revision, context_manifest)
        SELECT ?, id, ?, ?, 'streaming', ?, ? FROM projects WHERE id = ? AND owner_id = ?
        RETURNING ${turnColumns}
      `).get(randomUUID(), threadId, requestId, baseRevision,
        contextManifest === null ? null : JSON.stringify(contextManifest), projectId, this.ownerId);
      if (!row) throw new Error("Project not found.");
      this.database.prepare(`
        INSERT INTO messages (id, project_id, thread_id, client_request_id, role, content, status)
        VALUES (?, ?, ?, ?, 'user', ?, 'completed')
      `).run(randomUUID(), projectId, threadId, requestId, content);
      return { turn: decodeTurn(row), started: true };
    });
  }

  async finishTurn({ projectId, requestId, status, content, model, errorCode }: FinishTurnInput) {
    return this.transaction(() => {
      terminalTurnStatus.parse(status);
      const turn = this.findTurn(projectId, requestId);
      if (!turn || turn.status !== "streaming") return turn;
      const row = this.database.prepare(`
        UPDATE turns SET status = ?, error_code = ? WHERE project_id = ? AND request_id = ?
        RETURNING ${turnColumns}
      `).get(status, errorCode, projectId, requestId);
      this.database.prepare(`
        INSERT INTO messages (id, project_id, thread_id, client_request_id, role, content, status, model)
        VALUES (?, ?, ?, ?, 'assistant', ?, ?, ?)
      `).run(randomUUID(), projectId, turn.threadId, requestId, content, status, model);
      return decodeTurn(row);
    });
  }

  private findTurn(projectId: string, requestId: string) {
    const row = this.database.prepare(`
      SELECT ${turnColumns} FROM turns WHERE project_id = ${ownedProject} AND request_id = ?
    `).get(projectId, this.ownerId, requestId);
    return row ? decodeTurn(row) : null;
  }

  private transaction<T>(operation: () => T): T {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const result = operation();
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}
