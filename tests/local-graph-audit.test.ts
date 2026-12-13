import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openLocalDatabase, readLocalOwner } from "../src/server/local/database.mjs";

let directory: string;
let database: ReturnType<typeof openLocalDatabase>;
let owner: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "mindflow-audit-"));
  database = openLocalDatabase({ MINDFLOW_DATA_DIR: directory });
  owner = readLocalOwner(database);
  for (const suffix of ["1", "2"]) {
    database.prepare("INSERT INTO projects (id, owner_id, title) VALUES (?, ?, 'Project')").run("p" + suffix, owner);
    database.prepare("INSERT INTO nodes (project_id, id, title, kind) VALUES (?, ?, 'Topic', 'topic')").run("p" + suffix, "n" + suffix);
    database.prepare("INSERT INTO threads (project_id, id, title) VALUES (?, ?, 'Thread')").run("p" + suffix, "th" + suffix);
    database.prepare(`
      INSERT INTO turns (project_id, id, thread_id, request_id, status, base_revision)
      VALUES (?, ?, ?, 'turn-request', 'completed', 0)
    `).run("p" + suffix, "t" + suffix, "th" + suffix);
    database.prepare(`
      INSERT INTO messages (project_id, id, thread_id, client_request_id, role, content, status)
      VALUES (?, ?, ?, 'turn-request', 'user', 'Evidence', 'completed')
    `).run("p" + suffix, "m" + suffix, "th" + suffix);
  }
});

afterEach(() => {
  database.close();
  rmSync(directory, { recursive: true, force: true });
});

it("upgrades v3 while preserving graph, conversation, and installation rows", () => {
  database.exec("DROP TABLE graph_history; DROP TABLE graph_requests; DROP TABLE node_sources; DROP TABLE graph_events; DROP INDEX message_source_identity; PRAGMA user_version = 3");
  database.close();
  database = openLocalDatabase({ MINDFLOW_DATA_DIR: directory });
  expect(database.prepare("PRAGMA user_version").get()).toEqual({ user_version: 6 });
  expect(readLocalOwner(database)).toBe(owner);
  expect(database.prepare("SELECT title FROM nodes WHERE id = 'n1'").get()).toEqual({ title: "Topic" });
  expect(database.prepare("SELECT content FROM messages WHERE id = 'm1'").get()).toEqual({ content: "Evidence" });
  expect(database.prepare("SELECT count(*) AS count FROM graph_events").get()).toEqual({ count: 0 });
});

it("enforces revision and request uniqueness, validated JSON arrays, and same-project turns", () => {
  const event = database.prepare(`
    INSERT INTO graph_events (project_id, id, revision, request_id, request_hash, actor_type,
      actor_user_id, turn_id, operations, inverse)
    VALUES (?, ?, ?, ?, ?, 'user', ?, ?, ?, ?)
  `);
  const hash = "a".repeat(64);
  event.run("p1", "e1", 1, "req", hash, owner, "t1", "[]", "[]");
  event.run("p2", "e1", 1, "req", hash, owner, "t2", "[]", "[]");
  expect(() => event.run("p1", "e2", 1, "next", hash, owner, null, "[]", "[]")).toThrow(/unique/i);
  expect(() => event.run("p1", "e2", 2, "req", hash, owner, null, "[]", "[]")).toThrow(/unique/i);
  expect(() => event.run("p1", "e2", 2, "next", hash, owner, "t2", "[]", "[]")).toThrow(/foreign key/i);
  expect(() => event.run("p1", "e2", 2, "next", hash, "unknown", null, "[]", "[]")).toThrow(/foreign key/i);
  expect(() => event.run("p1", "e2", 2, "next", "g".repeat(64), owner, null, "[]", "[]")).toThrow(/check/i);
  expect(() => event.run("p1", "e2", 2, "next", hash, owner, null, "[", "[]")).toThrow(/check/i);
  expect(() => event.run("p1", "e2", 2, "next", hash, owner, null, "[]", "{}")).toThrow(/check/i);
  database.prepare("DELETE FROM projects WHERE id = 'p1'").run();
  expect(database.prepare("SELECT project_id FROM graph_events").all()).toEqual([{ project_id: "p2" }]);
});

it("enforces provenance same-project references and deduplication", () => {
  const source = database.prepare("INSERT INTO node_sources (project_id, node_id, message_id, source_type) VALUES (?, ?, ?, 'user')");
  expect(() => database.exec(`
    INSERT INTO node_sources (project_id, node_id, message_id, source_type) VALUES ('p1', 'n1', 'm1', 'assistant')
  `)).toThrow(/foreign key/i);
  source.run("p1", "n1", "m1");
  expect(() => source.run("p1", "n1", "m1")).toThrow(/unique/i);
  expect(() => source.run("p1", "n2", "m1")).toThrow(/foreign key/i);
  expect(() => source.run("p1", "n1", "m2")).toThrow(/foreign key/i);
  database.prepare("DELETE FROM projects WHERE id = 'p1'").run();
  expect(database.prepare("SELECT count(*) AS count FROM node_sources").get()).toEqual({ count: 0 });
});
