import { chmodSync, mkdtempSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openLocalDatabase, readLocalOwner } from "../src/server/local/database.mjs";

describe("local SQLite database", () => {
  let root: string;
  let env: Record<string, string>;
  let file: string;
  let database: DatabaseSync | undefined;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "mindflow-db-"));
    env = { MINDFLOW_DATA_DIR: join(root, "new-data") };
    file = join(env.MINDFLOW_DATA_DIR, "mindflow.sqlite");
  });

  afterEach(() => {
    database?.close();
    database = undefined;
    rmSync(root, { recursive: true, force: true });
  });

  it("reopens a migrated database with the same owner and project data", () => {
    const first = openLocalDatabase(env);
    let owner: string;
    try {
      owner = readLocalOwner(first);
      expect(owner).toMatch(/^[0-9a-f-]{36}$/);
      expect(first.prepare("PRAGMA user_version").get()).toEqual({ user_version: 6 });
      first.prepare("INSERT INTO projects (id, owner_id, title) VALUES ('p', ?, 'Demo')").run(owner);
    } finally {
      first.close();
    }

    database = openLocalDatabase(env);
    expect(readLocalOwner(database)).toBe(owner);
    expect(database.prepare("SELECT title FROM projects WHERE id = 'p'").get()).toEqual({ title: "Demo" });
    if (process.platform !== "win32") {
      expect(statSync(env.MINDFLOW_DATA_DIR).mode & 0o777).toBe(0o700);
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
  });

  it("upgrades a version 1 database without losing projects or changing its owner", () => {
    const old = openLocalDatabase(env);
    const owner = readLocalOwner(old);
    try {
      old.prepare("INSERT INTO projects (id, owner_id, title) VALUES ('p', ?, 'Existing')").run(owner);
      old.exec(`
        DROP TABLE graph_history; DROP TABLE graph_requests; DROP TABLE node_sources; DROP TABLE graph_events; DROP INDEX message_source_identity;
        DROP TABLE provider_credentials;
        DROP TABLE messages; DROP TABLE turns; DROP TABLE threads; PRAGMA user_version = 1;
      `);
    } finally {
      old.close();
    }
    database = openLocalDatabase(env);
    expect(database.prepare("PRAGMA user_version").get()).toEqual({ user_version: 6 });
    expect(readLocalOwner(database)).toBe(owner);
    expect(database.prepare("SELECT title FROM projects WHERE id = 'p'").get()).toEqual({ title: "Existing" });
    expect(database.prepare("SELECT count(*) AS count FROM messages").get()).toEqual({ count: 0 });
  });

  it("rejects foreign owners, cross-project edges, and duplicate links", () => {
    database = openLocalDatabase(env);
    const insertProject = database.prepare("INSERT INTO projects (id, owner_id, title) VALUES (?, ?, 'Demo')");
    expect(() => insertProject.run("unknown", "foreign")).toThrow(/foreign key/i);
    insertProject.run("p1", readLocalOwner(database));
    insertProject.run("p2", readLocalOwner(database));
    const insertNode = database.prepare("INSERT INTO nodes (project_id, id, title, kind) VALUES (?, ?, 'Topic', 'topic')");
    insertNode.run("p1", "one");
    insertNode.run("p1", "two");
    insertNode.run("p2", "foreign");
    const insertEdge = database.prepare(
      "INSERT INTO edges (project_id, id, source_id, target_id, relation) VALUES ('p1', ?, 'one', ?, 'related')",
    );
    expect(() => insertEdge.run("e0", "foreign")).toThrow(/foreign key/i);
    expect(() => insertEdge.run("e0", "one")).toThrow(/check constraint/i);
    insertEdge.run("e1", "two");
    expect(() => insertEdge.run("e2", "two")).toThrow(/unique constraint/i);
  });

  it("rolls back schema and version on a failing migration", () => {
    env.MINDFLOW_DATA_DIR = root;
    file = join(root, "mindflow.sqlite");
    const old = new DatabaseSync(file);
    old.exec("CREATE TABLE nodes (id TEXT)");
    old.close();
    chmodSync(file, 0o600);

    expect(() => openLocalDatabase(env)).toThrow(/nodes already exists/);
    database = new DatabaseSync(file);
    expect(database.prepare("PRAGMA user_version").get()).toEqual({ user_version: 0 });
    expect(database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all()).toEqual([{ name: "nodes" }]);
  });

  it("leaves a newer database untouched", () => {
    const old = openLocalDatabase(env);
    old.exec("PRAGMA user_version = 999");
    old.close();
    expect(() => openLocalDatabase(env)).toThrow("Unsupported local database schema version.");
    database = new DatabaseSync(file);
    expect(database.prepare("PRAGMA user_version").get()).toEqual({ user_version: 999 });
  });

  it.skipIf(process.platform === "win32")("refuses broad permissions and database symlinks", () => {
    openLocalDatabase(env).close();
    chmodSync(file, 0o644);
    expect(() => openLocalDatabase(env)).toThrow("private regular file");
    rmSync(file);
    symlinkSync(join(root, "missing.sqlite"), file);
    expect(() => openLocalDatabase(env)).toThrow("symbolic link");
    chmodSync(env.MINDFLOW_DATA_DIR, 0o755);
    expect(() => openLocalDatabase(env)).toThrow("private directory");
  });

  it("rejects multi-user mode before creating local files", () => {
    expect(() => openLocalDatabase({ ...env, APP_MODE: "multiuser" })).toThrow("Multi-user mode is not available");
    expect(() => statSync(env.MINDFLOW_DATA_DIR)).toThrow(/ENOENT/);
  });
});
