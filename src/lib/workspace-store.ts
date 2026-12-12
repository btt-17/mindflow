import { create } from "zustand";
import type { Locale } from "./i18n";

interface WorkspaceState {
  locale: Locale;
  activeView: "demo" | "empty";
  selectedId: string | null;
  setLocale: (locale: Locale) => void;
  select: (id: string | null) => void;
  open: (view: WorkspaceState["activeView"]) => void;
}

export const useWorkspace = create<WorkspaceState>((set) => ({
  locale: "en",
  activeView: "demo",
  selectedId: "goal",
  setLocale: (locale) => set({ locale }),
  select: (selectedId) => set({ selectedId }),
  open: (activeView) => set({ activeView, selectedId: activeView === "demo" ? "goal" : null }),
}));
