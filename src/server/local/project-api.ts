import type { Project } from "../../domain/graph";
import type { ProjectRepository } from "../../domain/storage";
import { withLocalApi } from "./api";
import { LocalProjectRepository } from "./projects";

export function withLocalProjects(
  request: Request,
  handler: (projects: ProjectRepository) => Promise<Response>,
): Promise<Response> {
  return withLocalApi(request, (database) => handler(new LocalProjectRepository(database)));
}

export function publicProject({ id, title, graphRevision, archivedAt }: Project) {
  return { id, title, graphRevision, archivedAt };
}
