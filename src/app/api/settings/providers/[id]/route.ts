import { z } from "zod";
import {
  credentialBodyLimit, replaceCredentialBody, withKeyBytes, withLocalCredentials,
} from "../../../../../server/local/credential-api";
import { readLocalJson } from "../../../../../server/local/read-json";
import { localJson } from "../../../../../server/local/session";

export const runtime = "nodejs";

type CredentialRouteContext = { params: Promise<{ id: string }> };
const credentialId = z.uuid();

export function PATCH(request: Request, { params }: CredentialRouteContext): Promise<Response> {
  return withLocalCredentials(request, async (store) => {
    const { id } = await params;
    if (!credentialId.safeParse(id).success) return localJson({ error: "INVALID_CREDENTIAL_ID" }, 400);
    const parsed = replaceCredentialBody.safeParse(await readLocalJson(request, credentialBodyLimit));
    if (!parsed.success) return localJson({ error: "INVALID_CREDENTIAL_INPUT" }, 400);
    const credential = await withKeyBytes(parsed.data.apiKey, (secret) => store.replace(id, secret));
    return credential ? localJson({ credential }) : localJson({ error: "CREDENTIAL_NOT_FOUND" }, 404);
  });
}

export function DELETE(request: Request, { params }: CredentialRouteContext): Promise<Response> {
  return withLocalCredentials(request, async (store) => {
    const { id } = await params;
    if (!credentialId.safeParse(id).success) return localJson({ error: "INVALID_CREDENTIAL_ID" }, 400);
    if (!await store.remove(id)) return localJson({ error: "CREDENTIAL_NOT_FOUND" }, 404);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  });
}
