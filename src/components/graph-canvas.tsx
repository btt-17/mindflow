"use client";

import { useState } from "react";
import {
  Background, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider,
  useReactFlow, type Edge, type Node, type NodeProps,
} from "@xyflow/react";
import { Maximize, Minus, Plus, Workflow } from "lucide-react";
import type { GraphSnapshot } from "@/domain/graph";
import type { Dictionary } from "@/lib/i18n";
import { Button } from "./ui/button";

type CanvasNode = Node<{ title: string; kind: string; styleKind: string }, "topic">;
const width = 190;
const height = 70;

function TopicCard({ data, selected }: NodeProps<CanvasNode>) {
  return (
    <div className="topic-card" data-kind={data.styleKind} data-selected={selected}>
      <Handle type="target" position={Position.Left} />
      <span><i />{data.kind}</span>
      <strong>{data.title}</strong>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = { topic: TopicCard };

function Canvas({ graph, dictionary, selectedId, select }: {
  graph: Pick<GraphSnapshot, "nodes" | "edges">;
  dictionary: Dictionary;
  selectedId: string | null;
  select: (id: string | null) => void;
}) {
  const flow = useReactFlow<CanvasNode, Edge>();
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [layoutStatus, setLayoutStatus] = useState<"idle" | "loading" | "error">("idle");

  async function layout() {
    setLayoutStatus("loading");
    try {
      const { default: ELK } = await import("elkjs/lib/elk.bundled.js");
      const result = await new ELK().layout({
        id: "root",
        layoutOptions: { "elk.algorithm": "layered", "elk.direction": "RIGHT", "elk.spacing.nodeNode": "44" },
        children: graph.nodes.map(({ id }) => ({ id, width, height })),
        edges: graph.edges.map(({ id, sourceId, targetId }) => ({ id, sources: [sourceId], targets: [targetId] })),
      });
      setPositions(Object.fromEntries((result.children ?? []).map(({ id, x = 0, y = 0 }) => [id, { x, y }])));
      setLayoutStatus("idle");
      requestAnimationFrame(() => void flow.fitView({ padding: 0.12, duration: 200 }));
    } catch {
      setLayoutStatus("error");
    }
  }

  const nodes: CanvasNode[] = graph.nodes.map((node) => ({
    id: node.id,
    type: "topic",
    position: positions[node.id] ?? node.position,
    width,
    height,
    selected: node.id === selectedId,
    data: { title: node.title, kind: dictionary.kinds[node.kind], styleKind: node.kind },
    ariaLabel: node.title,
  }));
  const edges: Edge[] = graph.edges.map((edge) => ({
    id: edge.id,
    source: edge.sourceId,
    target: edge.targetId,
    type: "smoothstep",
    focusable: false,
    ariaLabel: `${graph.nodes.find(({ id }) => id === edge.sourceId)?.title} · ${dictionary.relations[edge.relation]} · ${graph.nodes.find(({ id }) => id === edge.targetId)?.title}`,
    markerEnd: { type: MarkerType.ArrowClosed, color: "#81887b" },
    style: { stroke: "#81887b", strokeDasharray: edge.relation === "depends_on" ? "5 4" : undefined },
  }));

  return (
    <div className="canvas">
      <ReactFlow<CanvasNode, Edge>
        nodes={nodes} edges={edges} nodeTypes={nodeTypes}
        fitView fitViewOptions={{ padding: 0.12 }} minZoom={0.35} maxZoom={2}
        nodesDraggable={false} nodesConnectable={false} deleteKeyCode={null}
        onNodeClick={(_, node) => select(node.id)}
        onNodesChange={(changes) => {
          const selected = changes.find((change) => change.type === "select" && change.selected);
          if (selected?.type === "select") select(selected.id);
          else if (changes.some((change) => change.type === "select")) select(null);
        }}
        onPaneClick={() => select(null)}
        ariaLabelConfig={{
          "node.a11yDescription.default": dictionary.select,
          "node.a11yDescription.keyboardDisabled": dictionary.select,
        }}
      >
        <Background color="#d1d3c8" gap={20} size={1} />
      </ReactFlow>
      <div className="canvas-tools">
        <Button type="button" variant="outline" disabled={layoutStatus === "loading"} onClick={layout}>
          <Workflow aria-hidden size={16} />{layoutStatus === "loading" ? dictionary.loading : dictionary.layout}
        </Button>
        <div className="zoom-tools">
          <Button type="button" variant="outline" aria-label={dictionary.zoomOut} onClick={() => void flow.zoomOut()}><Minus size={16} /></Button>
          <Button type="button" variant="outline" aria-label={dictionary.fit} onClick={() => void flow.fitView({ padding: 0.12 })}><Maximize size={15} /></Button>
          <Button type="button" variant="outline" aria-label={dictionary.zoomIn} onClick={() => void flow.zoomIn()}><Plus size={16} /></Button>
        </div>
      </div>
      {layoutStatus === "error" && <p className="canvas-error" role="alert">{dictionary.layoutFailed}</p>}
    </div>
  );
}

export default function GraphCanvas(props: Parameters<typeof Canvas>[0]) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
}
