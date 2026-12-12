import { z } from "zod";
import { credentialLabel, credentialProvider, type CredentialRepository } from "../../domain/credentials";
import { withLocalApi } from "./api";
import { LocalCredentialRepository } from "./credentials";
import { localJson } from "./session";

const apiKey = z.string().min(8).max(4096).regex(/^[!-~]+$/);
export const createCredentialBody = z.strictObject({ provider: credentialProvider, label: credentialLabel, apiKey });
export const replaceCredentialBody = z.strictObject({ apiKey });
export const credentialBodyLimit = 32 * 1024;

export function withLocalCredentials(
  request: Request,
  handler: (credentials: CredentialRepository) => Promise<Response>,
): Promise<Response> {
  return withLocalApi(request, async (database) => {
    try {
      return await handler(new LocalCredentialRepository(database));
    } catch (error) {
      if (error instanceof Error && error.message === "VAULT_INVALID_CREDENTIAL") {
        return localJson({ error: "INVALID_CREDENTIAL_INPUT" }, 400);
      }
      throw error;
    }
  });
}

export async function withKeyBytes<T>(key: string, handler: (secret: Uint8Array) => Promise<T>): Promise<T> {
  const secret = Buffer.from(key, "ascii");
  try {
    return await handler(secret);
  } finally {
    secret.fill(0);
  }
}
