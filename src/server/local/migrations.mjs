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
  (database) => database.exec(`
    CREATE TABLE threads (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      scope_node_id TEXT,
      title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 160),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (project_id, id),
      FOREIGN KEY (project_id, scope_node_id) REFERENCES nodes(project_id, id)
    ) STRICT;

    CREATE TABLE turns (
      project_id TEXT NOT NULL,
      id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('streaming', 'completed', 'interrupted', 'failed')),
      base_revision INTEGER NOT NULL CHECK (base_revision >= 0),
      context_manifest TEXT CHECK (context_manifest IS NULL OR json_valid(context_manifest)),
      error_code TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (project_id, id),
      UNIQUE (project_id, request_id),
      UNIQUE (project_id, thread_id, request_id),
      FOREIGN KEY (project_id, thread_id) REFERENCES threads(project_id, id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE messages (
      project_id TEXT NOT NULL,
      id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      client_request_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('completed', 'interrupted', 'failed')),
      model TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (project_id, id),
      UNIQUE (project_id, client_request_id, role),
      CHECK (role = 'assistant' OR (status = 'completed' AND model IS NULL)),
      FOREIGN KEY (project_id, thread_id, client_request_id)
        REFERENCES turns(project_id, thread_id, request_id) ON DELETE CASCADE
    ) STRICT;

    CREATE INDEX messages_by_thread ON messages(project_id, thread_id, created_at);
  `),
  (database) => database.exec(`
    CREATE TABLE provider_credentials (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES installation(owner_id),
      provider TEXT NOT NULL CHECK (provider IN ('openai')),
      label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 80),
      masked_suffix TEXT NOT NULL CHECK (length(masked_suffix) = 4),
      ciphertext BLOB NOT NULL CHECK (length(ciphertext) BETWEEN 8 AND 4096),
      iv BLOB NOT NULL CHECK (length(iv) = 12),
      auth_tag BLOB NOT NULL CHECK (length(auth_tag) = 16),
      key_version TEXT NOT NULL,
      generation INTEGER NOT NULL DEFAULT 1 CHECK (generation > 0),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_test_at TEXT,
      test_status TEXT NOT NULL DEFAULT 'untested' CHECK (test_status IN ('untested', 'passed', 'failed')),
      CHECK ((test_status = 'untested') = (last_test_at IS NULL))
    ) STRICT;

    CREATE INDEX credentials_by_owner ON provider_credentials(owner_id, provider);
  `),
  (database) => database.exec(`
    CREATE TABLE graph_events (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision > 0),
      request_id TEXT NOT NULL,
      request_hash TEXT NOT NULL CHECK (length(request_hash) = 64 AND request_hash NOT GLOB '*[^0-9a-f]*'),
      actor_type TEXT NOT NULL CHECK (actor_type IN ('user', 'agent')),
      actor_user_id TEXT NOT NULL REFERENCES installation(owner_id),
      turn_id TEXT,
      operations TEXT NOT NULL
        CHECK (CASE WHEN json_valid(operations) THEN json_type(operations) = 'array' ELSE 0 END),
      inverse TEXT NOT NULL
        CHECK (CASE WHEN json_valid(inverse) THEN json_type(inverse) = 'array' ELSE 0 END),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (project_id, id),
      UNIQUE (project_id, revision),
      UNIQUE (project_id, request_id),
      FOREIGN KEY (project_id, turn_id) REFERENCES turns(project_id, id)
    ) STRICT;

    CREATE UNIQUE INDEX message_source_identity ON messages(project_id, id, role);

    CREATE TABLE node_sources (
      project_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      excerpt TEXT NOT NULL DEFAULT '',
      source_type TEXT NOT NULL CHECK (source_type IN ('user', 'assistant')),
      PRIMARY KEY (project_id, node_id, message_id),
      FOREIGN KEY (project_id, node_id) REFERENCES nodes(project_id, id) ON DELETE CASCADE,
      FOREIGN KEY (project_id, message_id, source_type) REFERENCES messages(project_id, id, role) ON DELETE CASCADE
    ) STRICT;

    CREATE INDEX graph_events_by_turn ON graph_events(project_id, turn_id);
    CREATE INDEX node_sources_by_message ON node_sources(project_id, message_id);
  `),
  (database) => database.exec(`
    CREATE TABLE graph_requests (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL,
      request_hash TEXT NOT NULL CHECK (length(request_hash) = 64 AND request_hash NOT GLOB '*[^0-9a-f]*'),
      revision INTEGER NOT NULL CHECK (revision >= 0),
      event_id TEXT,
      temporary_ids TEXT NOT NULL
        CHECK (CASE WHEN json_valid(temporary_ids) THEN json_type(temporary_ids) = 'object' ELSE 0 END),
      PRIMARY KEY (project_id, request_id),
      FOREIGN KEY (project_id, event_id) REFERENCES graph_events(project_id, id) ON DELETE CASCADE
    ) STRICT;
  `),
  (database) => database.exec(`
    CREATE TABLE graph_history (
      project_id TEXT NOT NULL,
      event_id TEXT NOT NULL,
      target_event_id TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('undo', 'redo')),
      PRIMARY KEY (project_id, event_id),
      CHECK (event_id <> target_event_id),
      FOREIGN KEY (project_id, event_id) REFERENCES graph_events(project_id, id) ON DELETE CASCADE,
      FOREIGN KEY (project_id, target_event_id) REFERENCES graph_events(project_id, id)
    ) STRICT;
  `),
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
