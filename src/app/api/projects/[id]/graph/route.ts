import { z } from "zod";
import { publicProject, withLocalProjects } from "../../../../../server/local/project-api";
import { localJson } from "../../../../../server/local/session";

export const runtime = "nodejs";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withLocalProjects(request, async (projects) => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return localJson({ error: "INVALID_PROJECT_ID" }, 400);
    const graph = await projects.readGraph(id);
    if (!graph) return localJson({ error: "PROJECT_NOT_FOUND" }, 404);
    return localJson({ graph: { ...graph, project: publicProject(graph.project) } });
  });
}
