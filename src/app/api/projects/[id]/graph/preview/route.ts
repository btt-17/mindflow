import { localGraphOperation, type GraphRouteContext } from "../../../../../../server/local/graph-api";

export const runtime = "nodejs";

export function POST(request: Request, context: GraphRouteContext): Promise<Response> {
  return localGraphOperation(request, context, "preview");
}
