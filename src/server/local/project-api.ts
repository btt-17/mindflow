import type { Project } from "../../domain/graph";
import type { ProjectRepository } from "../../domain/storage";
import { openLocalDatabase } from "./database.mjs";
import { LocalProjectRepository } from "./projects";
import { localErrorResponse, requireLocalSession } from "./session";

export async function withLocalProjects(
  request: Request,
  handler: (projects: ProjectRepository) => Promise<Response>,
): Promise<Response> {
  try {
    requireLocalSession(request);
    const database = openLocalDatabase();
    try {
      return await handler(new LocalProjectRepository(database));
    } finally {
      database.close();
    }
  } catch (error) {
    return localErrorResponse(error);
  }
}

export function publicProject({ id, title, graphRevision, archivedAt }: Project) {
  return { id, title, graphRevision, archivedAt };
}
