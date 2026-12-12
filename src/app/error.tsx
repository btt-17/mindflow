"use client";

import { Button } from "@/components/ui/button";
import { dictionaries } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace-store";

export default function RouteError({ reset }: { reset: () => void }) {
  const t = dictionaries[useWorkspace((state) => state.locale)];

  return (
    <main className="route-state" role="alert">
      <p>{t.failed}</p>
      <Button onClick={reset}>{t.retry}</Button>
    </main>
  );
}
