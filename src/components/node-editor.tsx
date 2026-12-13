"use client";

import { useEffect, useRef, type FormEvent } from "react";
import { nodeKinds, type GraphNode, type NodeKind } from "@/domain/graph";
import type { GraphOperation } from "@/domain/graph-operations";
import type { Dictionary } from "@/lib/i18n";
import { Button } from "./ui/button";

const control = "block w-full rounded-md border border-line bg-panel px-2 py-1.5 text-sm";

export function NodeEditor({ dictionary, node, busy, cancel, save }: {
  dictionary: Dictionary;
  node?: GraphNode;
  busy: boolean;
  cancel(): void;
  save(operation: GraphOperation): void;
}) {
  const t = dictionary.nodeEditor;
  const title = useRef<HTMLInputElement>(null);
  useEffect(() => { title.current?.focus(); }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields = {
      title: String(data.get("title")).trim(),
      summary: String(data.get("summary")),
      kind: data.get("kind") as NodeKind,
    };
    save(node ? { type: "update_node", id: node.id, expectedVersion: node.version, fields }
      : { type: "create_node", tempId: "tmp:node", ...fields, status: fields.kind === "decision" ? "proposed" : "active" });
  }

  return (
    <form method="post" onSubmit={submit} aria-label={node ? t.edit : t.add} className="mt-3">
      <fieldset disabled={busy} className="space-y-3">
        <label className="block text-sm">{t.title}
          <input ref={title} name="title" required maxLength={160} defaultValue={node?.title} className={control} />
        </label>
        <label className="block text-sm">{t.summary}
          <textarea name="summary" rows={3} maxLength={8000} defaultValue={node?.summary} className={control} />
        </label>
        <label className="block text-sm">{t.kind}
          <select name="kind" defaultValue={node?.kind ?? "topic"} className={control}>
            {nodeKinds.map((kind) => <option key={kind} value={kind}>{dictionary.kinds[kind]}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{t.save}</Button>
          <Button type="button" variant="ghost" onClick={cancel}>{t.cancel}</Button>
        </div>
      </fieldset>
    </form>
  );
}
