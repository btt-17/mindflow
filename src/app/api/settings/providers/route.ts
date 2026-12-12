import {
  createCredentialBody, credentialBodyLimit, withKeyBytes, withLocalCredentials,
} from "../../../../server/local/credential-api";
import { readLocalJson } from "../../../../server/local/read-json";
import { localJson } from "../../../../server/local/session";

export const runtime = "nodejs";

export function GET(request: Request): Promise<Response> {
  return withLocalCredentials(request, async (store) => localJson({ credentials: await store.list() }));
}

export function POST(request: Request): Promise<Response> {
  return withLocalCredentials(request, async (store) => {
    const parsed = createCredentialBody.safeParse(await readLocalJson(request, credentialBodyLimit));
    if (!parsed.success) return localJson({ error: "INVALID_CREDENTIAL_INPUT" }, 400);
    const { apiKey, label, provider } = parsed.data;
    const credential = await withKeyBytes(apiKey, (secret) => store.add({ label, provider, secret }));
    return localJson({ credential }, 201);
  });
}
