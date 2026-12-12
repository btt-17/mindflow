import { randomUUID } from "node:crypto";

const migrations = [
  (database) => {
    database.exec(`
      CREATE TABLE installation (
        slot INTEGER PRIMARY KEY CHECK (slot = 1),
        owner_id TEXT NOT NULL UNIQUE
      ) STRICT;

      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES installation(owner_id),
        title TEXT NOT NULL CHECK (length(trim(title)) > 0),
        graph_revision INTEGER NOT NULL DEFAULT 0 CHECK (graph_revision >= 0),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        archived_at TEXT
      ) STRICT;

      CREATE TABLE nodes (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        id TEXT NOT NULL,
        title TEXT NOT NULL CHECK (length(trim(title)) > 0),
        summary TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL CHECK (kind IN ('topic', 'question', 'idea', 'fact', 'decision', 'risk', 'task')),
        status TEXT NOT NULL DEFAULT 'active'
          CHECK (status IN ('proposed', 'active', 'confirmed', 'superseded', 'archived')),
        verification TEXT CHECK (verification IN ('unverified', 'verified')),
        position_x REAL NOT NULL DEFAULT 0,
        position_y REAL NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
        version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        archived_at TEXT,
        PRIMARY KEY (project_id, id)
      ) STRICT;

      CREATE TABLE edges (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        relation TEXT NOT NULL
          CHECK (relation IN ('hierarchy', 'related', 'depends_on', 'supports', 'contradicts', 'refines', 'supersedes')),
        rationale TEXT NOT NULL DEFAULT '',
        version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (project_id, id),
        UNIQUE (project_id, source_id, target_id, relation),
        CHECK (source_id <> target_id),
        FOREIGN KEY (project_id, source_id) REFERENCES nodes(project_id, id) ON DELETE CASCADE,
        FOREIGN KEY (project_id, target_id) REFERENCES nodes(project_id, id) ON DELETE CASCADE
      ) STRICT;

      CREATE INDEX edges_by_target ON edges(project_id, target_id);
    `);
    database.prepare("INSERT INTO installation (slot, owner_id) VALUES (1, ?)").run(randomUUID());
  },
];

/** @param {import("node:sqlite").DatabaseSync} database */
export function migrate(database) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const version = database.prepare("PRAGMA user_version").get()?.user_version;
    if (typeof version !== "number" || version < 0 || version > migrations.length) {
      throw new Error("Unsupported local database schema version.");
    }

    for (const migration of migrations.slice(version)) migration(database);
    if (version < migrations.length) database.exec(`PRAGMA user_version = ${migrations.length}`);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
