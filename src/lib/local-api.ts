export async function localRequest<T>(
  path: string, method: string, signal: AbortSignal, body?: string,
): Promise<{ ok: boolean; data: Partial<T>; error?: string }> {
  const session = await fetch("/api/local/session", { method: "POST", cache: "no-store", signal });
  if (!session.ok) return { ok: false, data: {}, error: "SESSION_FAILED" };
  const { csrfToken } = await session.json() as { csrfToken: string };
  const response = await fetch(path, {
    method, body, signal, cache: "no-store",
    headers: { "X-Mindflow-CSRF": csrfToken, ...(body && { "Content-Type": "application/json" }) },
  });
  if (response.status === 204) return { ok: response.ok, data: {} };
  const data = await response.json() as Partial<T> & { error?: string };
  return { ok: response.ok, data, error: data.error };
}
