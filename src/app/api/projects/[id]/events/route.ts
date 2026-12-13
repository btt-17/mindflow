import { localGraphEvents, type GraphRouteContext } from "../../../../../server/local/graph-api";

export const runtime = "nodejs";

export function GET(request: Request, context: GraphRouteContext): Promise<Response> {
  return localGraphEvents(request, context);
}
