import { LocalRequestError } from "./session";

export async function readLocalJson(request: Request, maxBytes: number): Promise<unknown> {
  const mediaType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json" || !request.body) {
    throw new LocalRequestError(400, "LOCAL_JSON_REQUIRED");
  }

  const reader = request.body.getReader();
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0;
    let text = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode()) as unknown;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new LocalRequestError(413, "LOCAL_BODY_TOO_LARGE");
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    if (error instanceof LocalRequestError) throw error;
    throw new LocalRequestError(400, "LOCAL_INVALID_JSON");
  } finally {
    reader.releaseLock();
  }
}
