import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { LocalConversationRepository } from "../src/server/local/conversations";
import { openLocalDatabase } from "../src/server/local/database.mjs";
import { LocalProjectRepository } from "../src/server/local/projects";

it("persists scoped threads and interrupted turns without duplicate messages", async () => {
  const dataDirectory = mkdtempSync(join(tmpdir(), "mindflow-conversations-"));
  const env = { MINDFLOW_DATA_DIR: dataDirectory };
  const database = openLocalDatabase(env);
  try {
    const projects = new LocalProjectRepository(database);
    const chat = new LocalConversationRepository(database);
    const first = await projects.createProject({ title: "First" });
    const second = await projects.createProject({ title: "Second" });
    database.prepare("INSERT INTO nodes (project_id, id, title, kind) VALUES (?, 'node', 'Topic', 'topic')").run(first.id);
    const thread = (await chat.createThread({ projectId: first.id, scopeNodeId: "node", title: "Node chat" }))!;
    const other = (await chat.createThread({ projectId: second.id, scopeNodeId: null, title: "Project chat" }))!;
    await expect(chat.createThread({ projectId: second.id, scopeNodeId: "node", title: "Invalid" })).rejects.toThrow(/foreign key/i);
    expect(await chat.listThreads(first.id)).toEqual([thread]);

    const input = {
      projectId: first.id, threadId: thread.id, requestId: "req", content: "Hello",
      baseRevision: 0, contextManifest: { nodeIds: ["node"] },
    };
    await expect(chat.beginTurn({ ...input, threadId: other.id })).rejects.toThrow(/foreign key/i);
    const firstTurn = await chat.beginTurn(input);
    expect(firstTurn.started).toBe(true);
    const insertMessage = database.prepare(`
      INSERT INTO messages (id, project_id, thread_id, client_request_id, role, content, status)
      VALUES ('invalid', ?, ?, 'req', 'assistant', 'Wrong scope', 'completed')
    `);
    expect(() => insertMessage.run(second.id, other.id)).toThrow(/foreign key/i);
    const restart = openLocalDatabase(env);
    try {
      const reopened = new LocalConversationRepository(restart);
      expect(await reopened.beginTurn(input)).toEqual({ turn: firstTurn.turn, started: false });
      await expect(reopened.beginTurn({ ...input, content: "Different" })).rejects.toThrow(/different turn/i);
      const interrupted = {
        projectId: first.id, requestId: input.requestId, status: "interrupted" as const,
        content: "Partial", model: "test-model", errorCode: "ABORTED",
      };
      const terminal = await reopened.finishTurn(interrupted);
      expect(terminal).toMatchObject({ status: "interrupted", contextManifest: input.contextManifest, errorCode: "ABORTED" });
      expect(await chat.finishTurn({ ...interrupted, status: "completed" })).toEqual(terminal);
      expect(await chat.readTurn(first.id, input.requestId)).toEqual(terminal);
      expect(await chat.listMessages(first.id, thread.id)).toMatchObject([
        { role: "user", status: "completed", content: "Hello" },
        { role: "assistant", status: "interrupted", content: "Partial", model: "test-model" },
      ]);
      expect(await chat.listMessages(second.id, thread.id)).toEqual([]);
      expect((await reopened.beginTurn({ ...input, projectId: second.id, threadId: other.id })).started).toBe(true);
    } finally {
      restart.close();
    }
  } finally {
    database.close();
    rmSync(dataDirectory, { recursive: true, force: true });
  }
});
