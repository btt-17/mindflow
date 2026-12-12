"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CredentialMetadata } from "@/domain/credentials";
import type { Dictionary, Locale } from "@/lib/i18n";
import { Button } from "./ui/button";

const endpoint = "/api/settings/providers";
const inputStyle = "w-full rounded-md border border-line bg-panel px-3 py-2 text-ink focus-visible:outline-2 focus-visible:outline-accent";
const password = {
  type: "password", name: "apiKey", autoComplete: "off", spellCheck: false, autoCapitalize: "none",
  required: true, minLength: 8, maxLength: 4096,
} as const;

interface SettingsResult {
  credentials?: CredentialMetadata[];
  credential?: CredentialMetadata;
  error?: string;
}

async function settingsRequest(path: string, method: string, signal: AbortSignal, body?: string) {
  const session = await fetch("/api/local/session", { method: "POST", cache: "no-store", signal });
  if (!session.ok) return { ok: false, data: { error: "SESSION_FAILED" } as SettingsResult };
  const { csrfToken } = await session.json() as { csrfToken: string };
  const response = await fetch(path, {
    method, body, signal, cache: "no-store",
    headers: { "X-Mindflow-CSRF": csrfToken, ...(body && { "Content-Type": "application/json" }) },
  });
  const data = response.status === 204 ? {} : await response.json() as SettingsResult;
  return { ok: response.ok, data };
}

export function ProviderSettings({ t, locale, onClose }: {
  t: Dictionary["settings"];
  locale: Locale;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const requests = useRef<AbortController>(null);
  const [rows, setRows] = useState<CredentialMetadata[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<{ id: string; kind: "replace" | "remove" } | null>(null);
  const errorMessage = error && Object.hasOwn(t.errors, error) ? t.errors[error as keyof typeof t.errors] : t.failed;

  useEffect(() => {
    const controller = new AbortController();
    requests.current = controller;
    if (!dialog.current?.open) dialog.current?.showModal();
    void settingsRequest(endpoint, "GET", controller.signal).then(({ ok, data }) => {
      if (controller.signal.aborted) return;
      if (ok && data.credentials) setRows(data.credentials);
      else setError(data.error ?? "FAILED");
    }).catch(() => { if (!controller.signal.aborted) setError("FAILED"); });
    return () => controller.abort();
  }, []);

  async function update(method: string, path: string, body?: string) {
    const signal = requests.current?.signal;
    if (!signal || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { ok, data } = await settingsRequest(path, method, signal, body);
      if (data.credential) {
        const item = data.credential;
        setRows((previous) => previous?.some(({ id }) => id === item.id)
          ? previous.map((row) => row.id === item.id ? item : row)
          : [...(previous ?? []), item]);
      }
      if (ok && method === "DELETE") {
        setRows((previous) => previous?.filter(({ id }) => path !== `${endpoint}/${id}`) ?? []);
      }
      if (ok) setAction(null);
      else setError(data.error ?? "FAILED");
    } catch {
      if (!signal.aborted) setError("FAILED");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>, id?: string) {
    event.preventDefault();
    const form = event.currentTarget;
    const keyField = form.elements.namedItem("apiKey") as HTMLInputElement;
    const apiKey = keyField.value;
    keyField.value = "";
    if (id) void update("PATCH", `${endpoint}/${id}`, JSON.stringify({ apiKey }));
    else {
      const labelField = form.elements.namedItem("label") as HTMLInputElement;
      const label = labelField.value;
      if (apiKey && label.includes(apiKey)) {
        labelField.value = "";
        setError("INVALID_CREDENTIAL_INPUT");
        return;
      }
      void update("POST", endpoint, JSON.stringify({ provider: "openai", label, apiKey }));
    }
  }

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="provider-settings-title"
      className="fixed inset-0 m-auto max-h-[90dvh] w-[92vw] max-w-2xl overflow-y-auto rounded-xl border border-line bg-panel p-5 text-ink shadow-xl backdrop:bg-ink/40 md:p-7">
      <header className="mb-4 flex items-center justify-between gap-3">
        <h2 id="provider-settings-title" className="text-xl font-semibold">{t.title}</h2>
        <Button type="button" variant="ghost" onClick={() => dialog.current?.close()}>{t.close}</Button>
      </header>
      <p className="mb-5 text-sm text-muted">{t.usage}</p>
      {error && <p role="alert" className="mb-4 text-sm text-red-800">{errorMessage}</p>}
      <p role="status" className="text-sm text-muted">{busy || (!rows && !error) ? t.working : ""}</p>
      <fieldset disabled={busy || (!rows && !error)} className="space-y-4">
        <form method="post" onSubmit={submit} className="grid items-end gap-3 rounded-lg border border-line bg-paper p-3 sm:grid-cols-2">
          <label className="text-sm">{t.label}<input name="label" className={inputStyle} required maxLength={80} /></label>
          <label className="text-sm">{t.apiKey}<input {...password} className={inputStyle} /></label>
          <Button type="submit" className="justify-self-start">{t.add}</Button>
        </form>
        {rows?.length === 0 && <p className="text-sm text-muted">{t.empty}</p>}
        <ul className="space-y-3">
          {rows?.map((item) => (
            <li key={item.id} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="font-semibold break-words">{item.label}</h3>
                  <p className="text-sm text-muted">OpenAI · ••••{item.maskedSuffix}</p>
                </div>
                <span className="status-pill">{t.status[item.testStatus]}</span>
              </div>
              {item.lastTestAt && <p className="mt-1 text-xs text-muted">{t.lastTest} {new Date(item.lastTestAt.includes("T") ? item.lastTestAt : item.lastTestAt.replace(" ", "T") + "Z").toLocaleString(locale)}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => void update("POST", `${endpoint}/${item.id}/test`)}>{t.test}</Button>
                <Button type="button" variant="outline" onClick={() => setAction({ id: item.id, kind: "replace" })}>{t.replace}</Button>
                <Button type="button" variant="ghost" onClick={() => setAction({ id: item.id, kind: "remove" })}>{t.remove}</Button>
              </div>
              {action?.id === item.id && (
                <form method="post" className="mt-3 border-t border-line pt-3" onSubmit={(event) => {
                  if (action.kind === "replace") submit(event, item.id);
                  else { event.preventDefault(); void update("DELETE", `${endpoint}/${item.id}`); }
                }}>
                  {action.kind === "replace"
                    ? <label className="text-sm">{t.newKey}<input {...password} className={inputStyle} /></label>
                    : <p className="text-sm text-muted">{t.removeQuestion}</p>}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button type="submit">{action.kind === "replace" ? t.save : t.confirmRemove}</Button>
                    <Button type="button" variant="ghost" onClick={() => setAction(null)}>{t.cancel}</Button>
                  </div>
                </form>
              )}
            </li>
          ))}
        </ul>
      </fieldset>
    </dialog>
  );
}
