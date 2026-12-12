import { useEffect, useRef, useState } from "react";
import type { GraphSnapshot, Project } from "@/domain/graph";
import { localRequest } from "./local-api";

type ProjectSummary = Omit<Project, "ownerId">;
type SavedGraph = Omit<GraphSnapshot, "project"> & { project: ProjectSummary };
interface OpenProject {
  project: ProjectSummary;
  graph?: SavedGraph;
  failed?: boolean;
}

const endpoint = "/api/projects";

export function useLocalProjects() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<"list" | "create" | null>(null);
  const [saved, setSaved] = useState<OpenProject | null>(null);
  const lifetime = useRef<AbortController>(null);
  const graphRequest = useRef<AbortController>(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void localRequest<{ projects: ProjectSummary[] }>(endpoint, "GET", controller.signal).then(({ ok, data }) => {
      if (controller.signal.aborted) return;
      if (ok && data.projects) setProjects(data.projects);
      else setError("list");
    }).catch(() => { if (!controller.signal.aborted) setError("list"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => {
      controller.abort();
      graphRequest.current?.abort();
    };
  }, []);

  function show(project: ProjectSummary) {
    graphRequest.current?.abort();
    const controller = new AbortController();
    graphRequest.current = controller;
    setSaved({ project });
    void localRequest<{ graph: SavedGraph }>(`${endpoint}/${project.id}/graph`, "GET", controller.signal)
      .then(({ ok, data }) => {
        if (controller.signal.aborted) return;
        if (ok && data.graph) setSaved({ project: data.graph.project, graph: data.graph });
        else setSaved({ project, failed: true });
      }).catch(() => { if (!controller.signal.aborted) setSaved({ project, failed: true }); });
  }

  function hide() {
    graphRequest.current?.abort();
    setSaved(null);
  }

  async function create(title: string) {
    const signal = lifetime.current?.signal;
    if (!signal || creating) return null;
    setCreating(true);
    setError(null);
    try {
      const { ok, data } = await localRequest<{ project: ProjectSummary }>(
        endpoint, "POST", signal, JSON.stringify({ title }),
      );
      if (ok && data.project && !signal.aborted) {
        const project = data.project;
        setProjects((existing) => [...existing, project]);
        show(project);
        return project;
      }
      if (!signal.aborted) setError("create");
    } catch {
      if (!signal.aborted) setError("create");
    } finally {
      if (!signal.aborted) setCreating(false);
    }
    return null;
  }

  return { projects, loading, creating, error, saved, show, hide, create };
}
