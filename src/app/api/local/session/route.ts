import { bootstrapLocalSession, localErrorResponse } from "../../../../server/local/session";

export const runtime = "nodejs";

export function POST(request: Request): Response {
  try {
    return bootstrapLocalSession(request);
  } catch (error) {
    return localErrorResponse(error);
  }
}
