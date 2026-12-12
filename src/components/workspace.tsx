"use client";

import { Component, lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { Box, ChevronRight, Circle, FolderOpen, GitFork, Languages, Network, Settings } from "lucide-react";
import { demoGraph } from "@/lib/demo";
import { dictionaries, type Dictionary, type Locale } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace-store";
import { ProviderSettings } from "./provider-settings";
import { Button } from "./ui/button";

const GraphCanvas = lazy(() => import("./graph-canvas"));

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
  const graph = useMemo(() => demoGraph(t), [t]);
  const current = activeView === "demo" ? graph.nodes.find(({ id }) => id === selectedId) : undefined;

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
            <Button className="project-button" variant="ghost" aria-pressed={activeView === "demo"} onClick={() => open("demo")}>
              <FolderOpen size={17} aria-hidden />{t.project}
            </Button>
            <Button className="project-button" variant="ghost" aria-pressed={activeView === "empty"} onClick={() => open("empty")}>
              <Box size={16} aria-hidden />{t.empty}
            </Button>
          </nav>
          {activeView === "demo" && (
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
              <h1 id="project-title">{activeView === "demo" ? t.project : t.empty}</h1>
            </div>
            {activeView === "demo" && <span className="demo-tag" title={t.demoNote}>{t.demo}</span>}
          </div>
          {activeView === "demo" ? (
            <GraphErrorBoundary dictionary={t}>
              <Suspense fallback={<div className="canvas-state" role="status">{t.loading}</div>}>
                <GraphCanvas graph={graph} dictionary={t} selectedId={selectedId} select={select} />
              </Suspense>
            </GraphErrorBoundary>
          ) : <div className="canvas-state"><Network size={28} aria-hidden />{t.emptyGraph}</div>}
        </section>
        <aside className="inspector" aria-labelledby="inspector-title">
          <h2 id="inspector-title">{t.inspector}</h2>
          {current ? (
            <>
              <span className="kind-label">{t.kinds[current.kind]}</span>
              <h3>{current.title}</h3>
              <span className="status-pill">{t.statuses[current.status]}</span>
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
