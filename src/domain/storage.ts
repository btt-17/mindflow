import { z } from "zod";
import type { GraphSnapshot, Project } from "./graph";

export const createProjectInput = z.strictObject({
  title: z.string().trim().min(1).max(160).refine((title) => !title.includes("\0"), "Invalid title"),
});

export type CreateProjectInput = z.infer<typeof createProjectInput>;

/** Bind each repository to a server-resolved owner before handling project requests. */
export interface ProjectRepository {
  listProjects(): Promise<Project[]>;
  createProject(input: CreateProjectInput): Promise<Project>;
  readGraph(projectId: string): Promise<GraphSnapshot | null>;
}
