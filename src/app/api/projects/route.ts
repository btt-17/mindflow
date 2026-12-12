import { createProjectInput } from "../../../domain/storage";
import { publicProject, withLocalProjects } from "../../../server/local/project-api";
import { readLocalJson } from "../../../server/local/read-json";
import { localJson } from "../../../server/local/session";

export const runtime = "nodejs";

export function GET(request: Request): Promise<Response> {
  return withLocalProjects(request, async (projects) => {
    return localJson({ projects: (await projects.listProjects()).map(publicProject) });
  });
}

export function POST(request: Request): Promise<Response> {
  return withLocalProjects(request, async (projects) => {
    const input = createProjectInput.safeParse(await readLocalJson(request, 4096));
    if (!input.success) return localJson({ error: "INVALID_PROJECT_INPUT" }, 400);
    return localJson({ project: publicProject(await projects.createProject(input.data)) }, 201);
  });
}
