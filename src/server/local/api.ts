import type { DatabaseSync } from "node:sqlite";
import { openLocalDatabase } from "./database.mjs";
import { localErrorResponse, requireLocalSession } from "./session";

export async function withLocalApi(
  request: Request,
  handler: (database: DatabaseSync) => Promise<Response>,
): Promise<Response> {
  try {
    requireLocalSession(request);
    const database = openLocalDatabase();
    try {
      return await handler(database);
    } finally {
      database.close();
    }
  } catch (error) {
    return localErrorResponse(error);
  }
}
