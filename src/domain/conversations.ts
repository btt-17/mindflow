import { z } from "zod";

const id = z.string();
export const terminalTurnStatus = z.enum(["completed", "interrupted", "failed"]);
const contextManifest = z.record(z.string(), z.json());

export const threadRecord = z.object({
  id, projectId: id, scopeNodeId: id.nullable(), title: z.string(), createdAt: z.string(),
});
export const turnRecord = z.object({
  id, projectId: id, threadId: id, requestId: id, createdAt: z.string(),
  status: z.union([z.literal("streaming"), terminalTurnStatus]),
  baseRevision: z.int().nonnegative(),
  contextManifest: contextManifest.nullable(),
  errorCode: z.string().nullable(),
});
export const messageRecord = z.object({
  id, projectId: id, threadId: id, requestId: id, createdAt: z.string(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  status: terminalTurnStatus,
  model: z.string().nullable(),
});

export type Thread = z.infer<typeof threadRecord>;
export type Turn = z.infer<typeof turnRecord>;
export type Message = z.infer<typeof messageRecord>;
export type BeginTurnInput = Pick<Turn, "projectId" | "threadId" | "requestId" | "baseRevision" | "contextManifest"> & {
  content: string;
};
export type FinishTurnInput = Pick<Turn, "projectId" | "requestId" | "errorCode"> & Pick<Message, "status" | "content" | "model">;

export interface ConversationRepository {
  createThread(input: Pick<Thread, "projectId" | "title" | "scopeNodeId">): Promise<Thread | null>;
  listThreads(projectId: string): Promise<Thread[]>;
  listMessages(projectId: string, threadId: string): Promise<Message[]>;
  readTurn(projectId: string, requestId: string): Promise<Turn | null>;
  beginTurn(input: BeginTurnInput): Promise<{ turn: Turn; started: boolean }>;
  finishTurn(input: FinishTurnInput): Promise<Turn | null>;
}
