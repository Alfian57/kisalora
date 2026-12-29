"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type WheelEvent } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import {
  getRelationshipCategoryPalette,
  type GraphCharacterNode,
  type RelationshipItem,
  type RelationshipStatus,
} from "@/modules/story/relationship-contracts";
import { Still } from "../creative-ui";
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  arrowHeadPoints,
  computeEdgeCurve,
  computeFitView,
  type NodePoint,
  type PositionMap,
} from "./graph-layout";
import css from "./relationships.module.css";

type CanvasProps = {
  nodes: GraphCharacterNode[];
  edges: RelationshipItem[];
  positions: PositionMap;
  editable: boolean;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  fitSignal: number;
  onPositionsChange: (next: PositionMap) => void;
  onNodeDragEnd: (characterId: string, point: NodePoint) => void;
  onSelectNode: (characterId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  onClearSelection: () => void;
  onConnectCharacters: (sourceId: string, targetId: string) => void;
};

type DragNodeState = {
  id: string;
  startClientX: number;
  startClientY: number;
  originX: number;
  originY: number;
  moved: boolean;
  current: NodePoint;
};

type PanState = {
  startClientX: number;
  startClientY: number;
  originPanX: number;
  originPanY: number;
  moved: boolean;
};

type ConnectState = {
  sourceId: string;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  dropTargetId: string | null;
};

function dashForStatus(status: RelationshipStatus): string | undefined {
  if (status === "strained") return "8 5";
  if (status === "past") return "3 5";
  if (status === "secret") return "10 4 2 4";
  return undefined;
}

export function GraphCanvas({
  nodes, edges, positions, editable, selectedNodeId, selectedEdgeId, fitSignal,
  onPositionsChange, onNodeDragEnd, onSelectNode, onSelectEdge, onClearSelection, onConnectCharacters,
}: CanvasProps) {
  const t = useTranslations("relationships");
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ panX: 0, panY: 0, zoom: 1 });
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const [connecting, setConnecting] = useState<ConnectState | null>(null);

  const dragNodeRef = useRef<DragNodeState | null>(null);
  const panRef = useRef<PanState | null>(null);
  const positionsRef = useRef(positions);
  useEffect(() => { positionsRef.current = positions; }, [positions]);

  const fitView = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setViewport(computeFitView(positionsRef.current, nodes.map((n) => n.id), rect.width, rect.height));
  }, [nodes]);

  useEffect(() => {
    const timer = window.requestAnimationFrame(fitView);
    return () => window.cancelAnimationFrame(timer);
  }, [fitView, fitSignal]);

  const clientToWorld = useCallback((clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - viewport.panX) / viewport.zoom,
      y: (clientY - rect.top - viewport.panY) / viewport.zoom,
    };
  }, [viewport]);

  const connectionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const edge of edges) {
      counts.set(edge.sourceCharacterId, (counts.get(edge.sourceCharacterId) ?? 0) + 1);
      counts.set(edge.targetCharacterId, (counts.get(edge.targetCharacterId) ?? 0) + 1);
    }
    return counts;
  }, [edges]);

  const renderedEdges = useMemo(() => {
    const groups = new Map<string, RelationshipItem[]>();
    for (const edge of edges) {
      const key = edge.sourceCharacterId < edge.targetCharacterId
        ? `${edge.sourceCharacterId}:${edge.targetCharacterId}`
        : `${edge.targetCharacterId}:${edge.sourceCharacterId}`;
      const list = groups.get(key) ?? [];
      list.push(edge);
      groups.set(key, list);
    }

    return edges.flatMap((edge) => {
      const sourcePos = positions[edge.sourceCharacterId];
      const targetPos = positions[edge.targetCharacterId];
      if (!sourcePos || !targetPos) return [];
      const key = edge.sourceCharacterId < edge.targetCharacterId
        ? `${edge.sourceCharacterId}:${edge.targetCharacterId}`
        : `${edge.targetCharacterId}:${edge.sourceCharacterId}`;
      const group = groups.get(key) ?? [edge];
      const rawIndex = group.findIndex((item) => item.id === edge.id);
      const isCanonical = edge.sourceCharacterId < edge.targetCharacterId;
      const parallelIndex = isCanonical ? rawIndex : group.length - 1 - rawIndex;
      return [{ edge, curve: computeEdgeCurve(sourcePos, targetPos, parallelIndex, group.length) }];
    });
  }, [edges, positions]);

  function zoomBy(delta: number) {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    setViewport((prev) => {
      const nextZoom = Math.max(0.35, Math.min(1.85, Number((prev.zoom + delta).toFixed(2))));
      const ratio = nextZoom / prev.zoom;
      return {
        zoom: nextZoom,
        panX: cx - (cx - prev.panX) * ratio,
        panY: cy - (cy - prev.panY) * ratio,
      };
    });
  }

  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    event.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const pointerX = event.clientX - rect.left;
    const pointerY = event.clientY - rect.top;
    const factor = event.deltaY < 0 ? 1.1 : 0.91;
    setViewport((prev) => {
      const nextZoom = Math.max(0.35, Math.min(1.85, prev.zoom * factor));
      const ratio = nextZoom / prev.zoom;
      return {
        zoom: nextZoom,
        panX: pointerX - (pointerX - prev.panX) * ratio,
        panY: pointerY - (pointerY - prev.panY) * ratio,
      };
    });
  }

  function handleCanvasPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("[data-graph-interactive='true']")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    panRef.current = {
      startClientX: event.clientX,
      startClientY: event.clientY,
      originPanX: viewport.panX,
      originPanY: viewport.panY,
      moved: false,
    };
    setPanning(true);
  }

  function handleCanvasPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (connecting) {
      const world = clientToWorld(event.clientX, event.clientY);
      const hovered = nodes.find((node) => {
        if (node.id === connecting.sourceId) return false;
        const pos = positions[node.id];
        if (!pos) return false;
        return world.x >= pos.x - 10 && world.x <= pos.x + NODE_WIDTH + 10
          && world.y >= pos.y - 10 && world.y <= pos.y + NODE_HEIGHT + 10;
      });
      setConnecting({ ...connecting, currentX: world.x, currentY: world.y, dropTargetId: hovered?.id ?? null });
      return;
    }

    if (dragNodeRef.current) {
      const drag = dragNodeRef.current;
      const dx = (event.clientX - drag.startClientX) / viewport.zoom;
      const dy = (event.clientY - drag.startClientY) / viewport.zoom;
      if (!drag.moved && Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY) > 4) {
        drag.moved = true;
      }
      if (drag.moved) {
        const nextPoint = { x: Math.round(drag.originX + dx), y: Math.round(drag.originY + dy) };
        drag.current = nextPoint;
        onPositionsChange({ ...positionsRef.current, [drag.id]: nextPoint });
      }
      return;
    }

    if (panRef.current) {
      const pan = panRef.current;
      const dx = event.clientX - pan.startClientX;
      const dy = event.clientY - pan.startClientY;
      if (!pan.moved && Math.hypot(dx, dy) > 4) pan.moved = true;
      setViewport((prev) => ({ ...prev, panX: pan.originPanX + dx, panY: pan.originPanY + dy }));
    }
  }

  function handleCanvasPointerUp() {
    if (connecting) {
      if (connecting.dropTargetId) {
        onConnectCharacters(connecting.sourceId, connecting.dropTargetId);
      }
      setConnecting(null);
      return;
    }

    if (dragNodeRef.current) {
      const drag = dragNodeRef.current;
      dragNodeRef.current = null;
      setDraggingId(null);
      if (drag.moved) {
        onNodeDragEnd(drag.id, drag.current);
      } else {
        onSelectNode(drag.id);
      }
      return;
    }

    if (panRef.current) {
      const pan = panRef.current;
      panRef.current = null;
      setPanning(false);
      if (!pan.moved) onClearSelection();
    }
  }

  function startNodeDrag(event: PointerEvent<HTMLDivElement>, nodeId: string) {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("[data-connect-handle='true']")) return;
    event.stopPropagation();
    const origin = positions[nodeId] ?? { x: 0, y: 0 };
    containerRef.current?.setPointerCapture(event.pointerId);
    dragNodeRef.current = {
      id: nodeId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: origin.x,
      originY: origin.y,
      moved: false,
      current: origin,
    };
    setDraggingId(nodeId);
  }

  function startConnectDrag(event: PointerEvent<HTMLButtonElement>, nodeId: string) {
    if (event.button !== 0 || !editable) return;
    event.stopPropagation();
    const pos = positions[nodeId] ?? { x: 0, y: 0 };
    const startX = pos.x + NODE_WIDTH + 6;
    const startY = pos.y + NODE_HEIGHT / 2;
    containerRef.current?.setPointerCapture(event.pointerId);
    setConnecting({ sourceId: nodeId, startX, startY, currentX: startX, currentY: startY, dropTargetId: null });
  }

  return (
    <div
      ref={containerRef}
      className={css.canvasShell}
      data-panning={panning || undefined}
      onWheel={handleWheel}
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handleCanvasPointerMove}
      onPointerUp={handleCanvasPointerUp}
      onPointerCancel={handleCanvasPointerUp}
    >
      {connecting && <div className={css.canvasBanner} role="status">{t("connectDrop")}</div>}

      <div
        className={css.canvasWorld}
        style={{
          transform: `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})`,
          ["--canvas-zoom" as string]: String(viewport.zoom),
        } as CSSProperties}
      >
        <svg className={css.edgeLayer} width="1" height="1" aria-hidden="true">
          {renderedEdges.map(({ edge, curve }) => {
            const palette = getRelationshipCategoryPalette(edge.category);
            const selected = edge.id === selectedEdgeId;
            const strokeWidth = (1.5 + edge.strength * 0.35) + (selected ? 1.2 : 0);
            return (
              <g key={edge.id}>
                <path
                  d={curve.path}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={18}
                  className={css.edgeHit}
                  data-graph-interactive="true"
                  onClick={(e) => { e.stopPropagation(); onSelectEdge(edge.id); }}
                />
                <path
                  d={curve.path}
                  fill="none"
                  stroke={palette.stroke}
                  strokeWidth={strokeWidth}
                  strokeDasharray={dashForStatus(edge.status)}
                  opacity={selected ? 1 : 0.85}
                />
                <polygon points={arrowHeadPoints(curve.end, curve.control, selected ? 10 : 8.5)} fill={palette.stroke} />
                {edge.direction === "mutual" && (
                  <polygon points={arrowHeadPoints(curve.start, curve.control, selected ? 10 : 8.5)} fill={palette.stroke} />
                )}
              </g>
            );
          })}
          {connecting && (
            <line
              x1={connecting.startX}
              y1={connecting.startY}
              x2={connecting.currentX}
              y2={connecting.currentY}
              stroke="var(--studio-green)"
              strokeWidth={2.4}
              strokeDasharray="6 5"
            />
          )}
        </svg>

        {renderedEdges.map(({ edge, curve }) => {
          const palette = getRelationshipCategoryPalette(edge.category);
          const selected = edge.id === selectedEdgeId;
          return (
            <Tooltip key={`pill-${edge.id}`} content={edge.label}>
              <button
                type="button"
                data-graph-interactive="true"
                data-selected={selected || undefined}
                className={css.edgePill}
                style={{
                  left: curve.labelX,
                  top: curve.labelY,
                  ["--edge-color" as string]: palette.stroke,
                } as CSSProperties}
                onClick={(e) => { e.stopPropagation(); onSelectEdge(edge.id); }}
              >
                <span className={css.edgePillText}>{edge.label}</span>
              </button>
            </Tooltip>
          );
        })}

        {nodes.map((node) => {
          const pos = positions[node.id] ?? { x: 0, y: 0 };
          const selected = node.id === selectedNodeId;
          const dropTarget = connecting?.dropTargetId === node.id;
          const bondCount = connectionCounts.get(node.id) ?? 0;
          return (
            <div
              key={node.id}
              role="button"
              tabIndex={0}
              data-graph-interactive="true"
              data-selected={selected || undefined}
              data-drop-target={dropTarget || undefined}
              data-dragging={draggingId === node.id || undefined}
              className={css.nodeCard}
              style={{ left: pos.x, top: pos.y }}
              onPointerDown={(e) => startNodeDrag(e, node.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectNode(node.id);
                }
              }}
            >
              <span className={css.nodeAvatar} data-empty={!node.imageId || undefined}>
                <Still id={node.imageId} alt={node.name} icon="user" />
              </span>
              <div className={css.nodeMeta}>
                <span className={css.nodeName}>{node.name}</span>
                <span className={css.nodeSub}>
                  {node.persona.archetype || node.role || node.identity}
                </span>
                <span className={css.nodeFoot}>{t("statsLinks", { count: bondCount })}</span>
              </div>
              {editable && (
                <Tooltip content={t("connectHandle", { name: node.name })}>
                  <button
                    type="button"
                    data-connect-handle="true"
                    data-graph-interactive="true"
                    className={css.connectHandle}
                    aria-label={t("connectHandle", { name: node.name })}
                    onPointerDown={(e) => startConnectDrag(e, node.id)}
                    onClick={(e) => { e.stopPropagation(); onSelectNode(node.id); }}
                  >
                    <Icon name="plus" size={13} />
                  </button>
                </Tooltip>
              )}
            </div>
          );
        })}
      </div>

      <div className={css.canvasHud} data-graph-interactive="true">
        <Tooltip content={t("zoomOut")}>
          <button type="button" className={css.iconBtn} onClick={() => zoomBy(-0.15)} aria-label={t("zoomOut")}>
            <Icon name="zoomOut" size={15} />
          </button>
        </Tooltip>
        <span className={css.zoomLabel}>{Math.round(viewport.zoom * 100)}%</span>
        <Tooltip content={t("zoomIn")}>
          <button type="button" className={css.iconBtn} onClick={() => zoomBy(0.15)} aria-label={t("zoomIn")}>
            <Icon name="zoomIn" size={15} />
          </button>
        </Tooltip>
        <Tooltip content={t("fitView")}>
          <button type="button" className={css.iconBtn} onClick={fitView} aria-label={t("fitView")}>
            <Icon name="fit" size={15} />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
