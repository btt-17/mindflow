import { useEffect, useRef, useState } from "react";
import type { GraphSnapshot, Project } from "@/domain/graph";
import type { GraphOperation } from "@/domain/graph-operations";
import { localRequest } from "./local-api";

type ProjectSummary = Omit<Project, "ownerId">;
type SavedGraph = Omit<GraphSnapshot, "project"> & { project: ProjectSummary };
interface OpenProject {
  project: ProjectSummary;
  graph?: SavedGraph;
  failed?: boolean;
}

const endpoint = "/api/projects";
type GraphWriteError = "conflict" | "confirmation" | "failed" | "refresh";
const conflicts = new Set(["GRAPH_REVISION_CONFLICT", "GRAPH_VERSION_CONFLICT", "GRAPH_REQUEST_CONFLICT"]);

export function useLocalProjects() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<"list" | "create" | null>(null);
  const [saved, setSaved] = useState<OpenProject | null>(null);
  const lifetime = useRef<AbortController>(null);
  const graphRequest = useRef<AbortController>(null);
  const activeProject = useRef<string>(null);
  const writeInFlight = useRef(false);
  const [writing, setWriting] = useState(false);
  const [writeError, setWriteError] = useState<GraphWriteError | null>(null);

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

  async function loadGraph(project: ProjectSummary, refresh = false) {
    graphRequest.current?.abort();
    const controller = new AbortController();
    graphRequest.current = controller;
    if (!refresh) setSaved({ project });
    try {
      const { ok, data } = await localRequest<{ graph: SavedGraph }>(`${endpoint}/${project.id}/graph`, "GET", controller.signal);
      if (controller.signal.aborted) return false;
      if (ok && data.graph) {
        setSaved({ project: data.graph.project, graph: data.graph });
        return true;
      }
    } catch {
      // The retry control is rendered with the failed snapshot.
    }
    if (!controller.signal.aborted) setSaved({ project, failed: true });
    return false;
  }

  function show(project: ProjectSummary) {
    activeProject.current = project.id;
    setWriteError(null);
    void loadGraph(project);
  }

  function hide() {
    activeProject.current = null;
    graphRequest.current?.abort();
    setSaved(null);
    setWriteError(null);
  }

  async function mutateGraph(operations: readonly GraphOperation[]) {
    const signal = lifetime.current?.signal;
    const project = saved?.graph?.project;
    if (!signal || signal.aborted || !project || writeInFlight.current || activeProject.current !== project.id) return null;
    writeInFlight.current = true;
    setWriting(true);
    setWriteError(null);
    const isCurrent = () => !signal.aborted && activeProject.current === project.id;
    try {
      const { ok, data, error } = await localRequest<{ temporaryIds: Record<string, string> }>(
        `${endpoint}/${project.id}/graph/operations`, "POST", signal,
        JSON.stringify({ baseRevision: project.graphRevision, requestId: crypto.randomUUID(), operations }),
      );
      if (!isCurrent()) return null;
      if (!ok) {
        if (error && conflicts.has(error)) {
          await loadGraph(project, true);
          if (isCurrent()) setWriteError("conflict");
        } else setWriteError(error === "GRAPH_CONFIRMATION_REQUIRED" ? "confirmation" : "failed");
        return null;
      }
      const refreshed = await loadGraph(project, true);
      if (!isCurrent()) return null;
      if (!refreshed) setWriteError("refresh");
      return data.temporaryIds ?? {};
    } catch {
      if (isCurrent()) {
        await loadGraph(project, true);
        if (isCurrent()) setWriteError("failed");
      }
      return null;
    } finally {
      writeInFlight.current = false;
      if (!signal.aborted) setWriting(false);
    }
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

  return { projects, loading, creating, error, saved, show, hide, create, mutateGraph, writing, writeError };
}
