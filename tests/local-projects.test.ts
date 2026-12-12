import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateProjectInput, ProjectRepository } from "../src/domain/storage";
import { openLocalDatabase, readLocalOwner } from "../src/server/local/database.mjs";
import { LocalProjectRepository } from "../src/server/local/projects";

describe("local project repository", () => {
  let root: string;
  let env: Record<string, string>;
  let database: DatabaseSync;
  let projects: ProjectRepository;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "mindflow-projects-"));
    env = { MINDFLOW_DATA_DIR: join(root, "data") };
    database = openLocalDatabase(env);
    projects = new LocalProjectRepository(database);
  });

  afterEach(() => {
    database.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("creates and lists projects under the installation owner, even after reopen", async () => {
    expect(await projects.listProjects()).toEqual([]);
    const ownerId = readLocalOwner(database);
    const project = await projects.createProject({ title: "  Notes  " });
    expect(project).toEqual({
      id: expect.stringMatching(/^[a-f0-9-]{36}$/), ownerId, title: "Notes",
      graphRevision: 0, archivedAt: null,
    });

    const reopened = openLocalDatabase(env);
    try {
      const reopenedProjects = new LocalProjectRepository(reopened);
      expect(readLocalOwner(reopened)).toBe(ownerId);
      expect(await reopenedProjects.listProjects()).toEqual([project]);
      expect(await reopenedProjects.readGraph(project.id)).toEqual({ project, nodes: [], edges: [] });
      expect(await reopenedProjects.readGraph("missing")).toBeNull();
    } finally {
      reopened.close();
    }
  });

  it("rejects invalid title and client-supplied owner fields without writing", async () => {
    const extraField = { title: "Notes", ownerId: "foreign" } as CreateProjectInput;
    await expect(projects.createProject({ title: " " })).rejects.toThrow();
    await expect(projects.createProject({ title: "x".repeat(161) })).rejects.toThrow();
    await expect(projects.createProject(extraField)).rejects.toThrow();
    expect(await projects.listProjects()).toEqual([]);
  });

  it("maps graph rows from only the requested project even when node IDs overlap", async () => {
    const first = await projects.createProject({ title: "First" });
    const second = await projects.createProject({ title: "Second" });
    const insertNode = database.prepare(`
      INSERT INTO nodes (project_id, id, title, summary, kind, status, verification,
        position_x, position_y, pinned, version)
      VALUES (?, ?, ?, 'Source summary', 'fact', 'confirmed', 'verified', 3.5, -8, 1, 4)
    `);
    insertNode.run(first.id, "a", "First source");
    insertNode.run(first.id, "b", "First claim");
    insertNode.run(second.id, "a", "Second source");
    insertNode.run(second.id, "b", "Second claim");
    const insertEdge = database.prepare(`
      INSERT INTO edges (project_id, id, source_id, target_id, relation, rationale, version)
      VALUES (?, 'edge', 'a', 'b', ?, 'Source links to claim', 2)
    `);
    insertEdge.run(first.id, "supports");
    insertEdge.run(second.id, "refines");
    database.prepare("UPDATE projects SET graph_revision = 3 WHERE id = ?").run(first.id);

    expect(await projects.readGraph(first.id)).toEqual({
      project: { ...first, graphRevision: 3 },
      nodes: ["First source", "First claim"].map((title, index) => ({
        id: index === 0 ? "a" : "b", projectId: first.id, title, summary: "Source summary",
        kind: "fact", status: "confirmed", verification: "verified",
        position: { x: 3.5, y: -8 }, pinned: true, version: 4,
      })),
      edges: [{
        id: "edge", projectId: first.id, sourceId: "a", targetId: "b",
        relation: "supports", rationale: "Source links to claim", version: 2,
      }],
    });
    expect((await projects.readGraph(second.id))?.edges[0]).toMatchObject({ projectId: second.id, relation: "refines" });
  });

  it("reads a consistent snapshot when another connection commits mid-read", async () => {
    const project = await projects.createProject({ title: "Notes" });
    database.exec("PRAGMA journal_mode = WAL");
    const writer = openLocalDatabase(env);
    const prepare = database.prepare.bind(database);
    const read = vi.spyOn(database, "prepare").mockImplementation((sql) => {
      if (sql.includes("FROM nodes")) {
        writer.exec("BEGIN IMMEDIATE");
        writer.prepare("UPDATE projects SET graph_revision = 1 WHERE id = ?").run(project.id);
        writer.prepare("INSERT INTO nodes (project_id, id, title, kind) VALUES (?, 'n', 'New', 'topic')").run(project.id);
        writer.exec("COMMIT");
      }
      return prepare(sql);
    });

    try {
      expect(await projects.readGraph(project.id)).toEqual({ project, nodes: [], edges: [] });
    } finally {
      read.mockRestore();
      writer.close();
    }
    const next = await projects.readGraph(project.id);
    expect(next?.project.graphRevision).toBe(1);
    expect(next?.nodes).toHaveLength(1);
  });

  it("closes the read transaction after a storage failure", async () => {
    const project = await projects.createProject({ title: "Notes" });
    database.exec("DROP TABLE edges");
    await expect(projects.readGraph(project.id)).rejects.toThrow(/no such table/);
    expect(() => database.exec("BEGIN; ROLLBACK")).not.toThrow();
  });
});
