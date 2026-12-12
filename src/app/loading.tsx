"use client";

import { dictionaries } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace-store";

export default function Loading() {
  const t = dictionaries[useWorkspace((state) => state.locale)];
  return <main className="route-state" role="status">{t.loading}</main>;
}
