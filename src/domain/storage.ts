import type { GraphSnapshot, Project } from "./graph";

export interface ProjectRepository {
  listProjects(ownerId: string): Promise<Project[]>;
  readGraph(ownerId: string, projectId: string): Promise<GraphSnapshot | null>;
}
