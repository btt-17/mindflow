"use client";

import { Component, lazy, Suspense, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Box, ChevronRight, Circle, FolderOpen, GitFork, Languages, Network, Settings } from "lucide-react";
import type { GraphOperation } from "@/domain/graph-operations";
import { demoGraph } from "@/lib/demo";
import { dictionaries, type Dictionary, type Locale } from "@/lib/i18n";
import { useLocalProjects } from "@/lib/local-projects";
import { useWorkspace } from "@/lib/workspace-store";
import { NodeEditor } from "./node-editor";
import { ProviderSettings } from "./provider-settings";
import { Button } from "./ui/button";

const GraphCanvas = lazy(() => import("./graph-canvas"));
const emptyGraph = { nodes: [], edges: [] };

class GraphErrorBoundary extends Component<{ children: ReactNode; dictionary: Dictionary }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="canvas-state" role="alert">
        <p>{this.props.dictionary.failed}</p>
        <Button onClick={() => window.location.reload()}>{this.props.dictionary.retry}</Button>
      </div>
    );
  }
}

export function Workspace() {
  const { locale, activeView, selectedId, setLocale, select, open } = useWorkspace();
  const t = dictionaries[locale];
  const [settingsOpen, setSettingsOpen] = useState(false);
  const demo = useMemo(() => demoGraph(t), [t]);
  const local = useLocalProjects();
  const [editor, setEditor] = useState<{ projectId: string; nodeId: string | null } | null>(null);
  const isDemo = !local.saved && activeView === "demo";
  const graph = local.saved?.graph ?? (isDemo ? demo : emptyGraph);
  const current = graph.nodes.find(({ id }) => id === selectedId);
  const editable = local.saved?.graph && local.saved.project.archivedAt === null;
  const activeEditor = editable && editor && editor.projectId === local.saved?.project.id &&
    (editor.nodeId === null || editor.nodeId === current?.id) ? editor : null;
  const projectTitle = local.saved?.project.title ?? (isDemo ? t.project : t.empty);

  function openSample(view: "demo" | "empty") {
    setEditor(null);
    local.hide();
    open(view);
  }

  async function addProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const title = (form.elements.namedItem("title") as HTMLInputElement).value.trim();
    if (await local.create(title)) {
      setEditor(null);
      select(null);
      form.reset();
    }
  }

  function openEditor(nodeId: string | null) {
    if (local.saved) setEditor({ projectId: local.saved.project.id, nodeId });
  }

  async function saveNode(operation: GraphOperation) {
    const result = await local.mutateGraph([operation]);
    if (result) {
      setEditor(null);
      if (operation.type === "create_node") select(result[operation.tempId] ?? null);
    }
  }

  useEffect(() => { document.documentElement.lang = locale; }, [locale]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="wordmark"><span><Network size={19} aria-hidden /></span>Mindflow</div>
        <div className="topbar-controls">
          <span className="local-status"><i />{t.local}</span>
          <label className="language-select">
            <Languages size={16} aria-hidden />
            <select aria-label={t.language} value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
              <option value="en" lang="en">English</option><option value="vi" lang="vi">Tiếng Việt</option>
            </select>
          </label>
          <Button type="button" variant="ghost" aria-label={t.settings.title} title={t.settings.title}
            aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}><Settings size={18} aria-hidden /></Button>
        </div>
      </header>
      <main className="workspace-grid">
        <aside className="sidebar">
          <nav aria-label={t.projects}>
            <h2>{t.projects}</h2>
            <Button className="project-button" variant="ghost" aria-pressed={isDemo} onClick={() => openSample("demo")}>
              <FolderOpen size={17} aria-hidden /><span>{t.project} · {t.demo}</span>
            </Button>
            <Button className="project-button" variant="ghost" aria-pressed={!local.saved && activeView === "empty"} onClick={() => openSample("empty")}>
              <Box size={16} aria-hidden />{t.empty}
            </Button>
            {local.projects.map((project) => (
              <Button key={project.id} className="project-button max-w-full" variant="ghost"
                aria-pressed={local.saved?.project.id === project.id}
                onClick={() => { setEditor(null); select(null); local.show(project); }}>
                <FolderOpen size={17} aria-hidden className="shrink-0" />
                <span className="min-w-0 wrap-anywhere">{project.title}</span>
              </Button>
            ))}
            <form method="post" className="mt-3 w-full space-y-2" onSubmit={addProject}>
              <label className="text-sm">{t.projectName}
                <input name="title" required maxLength={160} className="w-full rounded-md border border-line px-2 py-1.5" />
              </label>
              <Button type="submit" variant="outline" disabled={local.creating || local.loading}>{t.createProject}</Button>
            </form>
            <p role="status" className="text-sm text-muted">{local.loading ? t.loadingProjects : local.creating ? t.creatingProject : ""}</p>
            {local.error && <p role="alert" className="text-sm text-red-800">{local.error === "list" ? t.projectsFailed : t.projectCreateFailed}</p>}
          </nav>
          {graph.nodes.length > 0 && (
            <nav className="outline" aria-label={t.outline}>
              <h2>{t.outline}</h2>
              {graph.nodes.map((node) => (
                <Button key={node.id} className="project-button" variant="ghost" aria-pressed={node.id === selectedId} onClick={() => select(node.id)}>
                  <Circle size={12} aria-hidden />{node.title}
                </Button>
              ))}
            </nav>
          )}
        </aside>
        <section className="graph-panel" aria-labelledby="project-title">
          <div className="project-header">
            <div>
              <div className="graph-label"><GitFork size={14} aria-hidden />{t.graph}</div>
              <h1 id="project-title" className="wrap-anywhere">{projectTitle}</h1>
            </div>
            {isDemo && <span className="demo-tag" title={t.demoNote}>{t.demo}</span>}
            {local.saved?.project.archivedAt && <span className="demo-tag">{t.readOnly}</span>}
            {editable && <Button type="button" disabled={local.writing} onClick={() => openEditor(null)}>{t.nodeEditor.add}</Button>}
          </div>
          {local.saved?.failed ? (
            <div className="canvas-state" role="alert">{t.failed}
              <Button onClick={() => local.saved && local.show(local.saved.project)}>{t.retry}</Button>
            </div>
          ) : local.saved && !local.saved.graph ? (
            <div className="canvas-state" role="status">{t.loading}</div>
          ) : graph.nodes.length ? (
            <GraphErrorBoundary key={local.saved?.project.id ?? "demo"} dictionary={t}>
              <Suspense fallback={<div className="canvas-state" role="status">{t.loading}</div>}>
                <GraphCanvas graph={graph} dictionary={t} selectedId={selectedId} select={select} />
              </Suspense>
            </GraphErrorBoundary>
          ) : <div className="canvas-state"><Network size={28} aria-hidden />{t.emptyGraph}</div>}
        </section>
        <aside className="inspector" aria-labelledby="inspector-title">
          <h2 id="inspector-title">{t.inspector}</h2>
          {local.writing && <p role="status">{t.nodeEditor.saving}</p>}
          {local.writeError && <p role="alert">{t.nodeEditor.errors[local.writeError]}</p>}
          {activeEditor ? (
            <NodeEditor key={activeEditor.nodeId ? `${current?.id}:${current?.version}` : activeEditor.projectId}
              dictionary={t} node={activeEditor.nodeId ? current : undefined} busy={local.writing}
              cancel={() => setEditor(null)} save={saveNode} />
          ) : current ? (
            <>
              <span className="kind-label">{t.kinds[current.kind]}</span>
              <h3>{current.title}</h3>
              <span className="status-pill">{t.statuses[current.status]}</span>
              {editable && current.status !== "archived" && <Button type="button" variant="outline" className="ml-2"
                disabled={local.writing} onClick={() => openEditor(current.id)}>{t.nodeEditor.edit}</Button>}
              <section className="detail-section">
                <h4>{t.details}</h4><p>{current.summary}</p>
              </section>
              <section className="detail-section">
                <h4>{t.relationships}</h4>
                {graph.edges.filter(({ sourceId, targetId }) => current.id === sourceId || current.id === targetId).map((edge) => {
                  const related = graph.nodes.find(({ id }) => id === (current.id === edge.sourceId ? edge.targetId : edge.sourceId));
                  if (!related) return null;
                  return (
                    <Button key={edge.id} className="relation-button" variant="outline" onClick={() => select(related.id)}>
                      <span>{related.title}<small>{current.id === edge.sourceId ? "→" : "←"} {t.relations[edge.relation]}</small></span>
                      <ChevronRight size={14} aria-hidden />
                    </Button>
                  );
                })}
                {!graph.edges.some(({ sourceId, targetId }) => current.id === sourceId || current.id === targetId) && <p>{t.none}</p>}
              </section>
            </>
          ) : <p>{t.select}</p>}
        </aside>
      </main>
      {settingsOpen && <ProviderSettings t={t.settings} locale={locale} onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
