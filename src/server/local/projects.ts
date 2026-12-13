import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { edgeRelations, nodeKinds, nodeStatuses, type GraphSnapshot, type Project } from "../../domain/graph";
import { createProjectInput, type CreateProjectInput, type ProjectRepository } from "../../domain/storage";
import { readLocalOwner } from "./database.mjs";

const projectColumns = "id, owner_id AS ownerId, title, graph_revision AS graphRevision, archived_at AS archivedAt";
const projectRow = z.object({
  id: z.string(),
  ownerId: z.string(),
  title: z.string(),
  graphRevision: z.int().nonnegative(),
  archivedAt: z.string().nullable(),
});

const nodeRow = z.object({
  archivedAt: z.string().nullable(),
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  summary: z.string(),
  kind: z.enum(nodeKinds),
  status: z.enum(nodeStatuses),
  verification: z.enum(["unverified", "verified"]).nullable(),
  x: z.number(),
  y: z.number(),
  pinned: z.union([z.literal(0), z.literal(1)]),
  version: z.int().positive(),
});

const edgeRow = z.object({
  id: z.string(),
  projectId: z.string(),
  sourceId: z.string(),
  targetId: z.string(),
  relation: z.enum(edgeRelations),
  rationale: z.string(),
  version: z.int().positive(),
});

export function readLocalProject(database: DatabaseSync, ownerId: string, projectId: string) {
  const row = database.prepare(`SELECT ${projectColumns} FROM projects WHERE id = ? AND owner_id = ?`).get(projectId, ownerId);
  return row ? projectRow.parse(row) : null;
}

export class LocalProjectRepository implements ProjectRepository {
  private readonly ownerId: string;

  constructor(private readonly database: DatabaseSync) {
    this.ownerId = readLocalOwner(database);
  }

  async listProjects(): Promise<Project[]> {
    const rows = this.database.prepare(`
      SELECT ${projectColumns}
      FROM projects WHERE owner_id = ? ORDER BY title COLLATE NOCASE, id
    `).all(this.ownerId);
    return rows.map((row) => projectRow.parse(row));
  }

  async createProject(input: CreateProjectInput): Promise<Project> {
    const { title } = createProjectInput.parse(input);
    const row = this.database.prepare(`
      INSERT INTO projects (id, owner_id, title)
      VALUES (?, ?, ?) RETURNING ${projectColumns}
    `).get(randomUUID(), this.ownerId, title);
    return projectRow.parse(row);
  }

  async readGraph(projectId: string): Promise<GraphSnapshot | null> {
    this.database.exec("BEGIN");
    try {
      const project = readLocalProject(this.database, this.ownerId, projectId);
      const rows = project ? readLocalGraphRows(this.database, project.id) : null;
      const snapshot = project && rows
        ? { project, edges: rows.edges, nodes: rows.nodes }
        : null;
      this.database.exec("COMMIT");
      return snapshot;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}

export function readLocalGraphRows(database: DatabaseSync, projectId: string) {
  const archiveTimes = new Map<string, string | null>();
  const nodes = database.prepare(`
    SELECT id, project_id AS projectId, title, summary, kind, status, verification, archived_at AS archivedAt,
      position_x AS x, position_y AS y, pinned, version
    FROM nodes WHERE project_id = ? ORDER BY id
  `).all(projectId).map((row) => {
    const { x, y, pinned, archivedAt, ...node } = nodeRow.parse(row);
    archiveTimes.set(node.id, archivedAt);
    return { ...node, position: { x, y }, pinned: pinned === 1 };
  });

  const edges = database.prepare(`
    SELECT id, project_id AS projectId, source_id AS sourceId, target_id AS targetId,
      relation, rationale, version
    FROM edges WHERE project_id = ? ORDER BY id
  `).all(projectId).map((row) => edgeRow.parse(row));

  return { nodes, edges, archiveTimes };
}
