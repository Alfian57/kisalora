"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type WheelEvent } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import {
  getPlaceCategoryPalette,
  placeTypes,
  type LocationConnectionItem,
  type LocationConnectionStatus,
  type PlaceNodeItem,
} from "@/modules/world/place-contracts";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { Still } from "../creative-ui";
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  arrowHeadPoints,
  computeEdgeCurve,
  computeFitView,
  type NodePoint,
  type PositionMap,
} from "../relationships/graph-layout";
import css from "../relationships/relationships.module.css";

type CanvasProps = {
  nodes: PlaceNodeItem[];
  edges: LocationConnectionItem[];
  positions: PositionMap;
  editable: boolean;
  creativeConfig?: NormalizedCreativeConfig;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  fitSignal: number;
  onPositionsChange: (next: PositionMap) => void;
  onNodeDragEnd: (locationId: string, point: NodePoint) => void;
  onSelectNode: (locationId: string) => void;
  onSelectEdge: (connectionId: string) => void;
  onClearSelection: () => void;
  onConnectPlaces: (sourceId: string, targetId: string) => void;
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

function dashForStatus(status: LocationConnectionStatus): string | undefined {
  if (status === "restricted") return "8 5";
  if (status === "blocked") return "3 5";
  if (status === "hidden") return "10 4 2 4";
  return undefined;
}

const builtinPlaceTypeSet = new Set<string>(placeTypes);

export function PlaceCanvas({
  nodes, edges, positions, editable, creativeConfig, selectedNodeId, selectedEdgeId, fitSignal,
  onPositionsChange, onNodeDragEnd, onSelectNode, onSelectEdge, onClearSelection, onConnectPlaces,
}: CanvasProps) {
  const t = useTranslations("places");
  const placeTypeLabel = (kind: string) => {
    const custom = creativeConfig?.placeTypes.find((item) => item.slug === kind);
    if (custom) return custom.label;
    return builtinPlaceTypeSet.has(kind) ? t(`types.${kind as (typeof placeTypes)[number]}`) : kind;
  };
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
    const frame = window.requestAnimationFrame(fitView);
    return () => window.cancelAnimationFrame(frame);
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
      counts.set(edge.sourceLocationId, (counts.get(edge.sourceLocationId) ?? 0) + 1);
      counts.set(edge.targetLocationId, (counts.get(edge.targetLocationId) ?? 0) + 1);
    }
    return counts;
  }, [edges]);

  const renderedEdges = useMemo(() => {
    const groups = new Map<string, LocationConnectionItem[]>();
    for (const edge of edges) {
      const key = edge.sourceLocationId < edge.targetLocationId
        ? `${edge.sourceLocationId}:${edge.targetLocationId}`
        : `${edge.targetLocationId}:${edge.sourceLocationId}`;
      const list = groups.get(key) ?? [];
      list.push(edge);
      groups.set(key, list);
    }

    return edges.flatMap((edge) => {
      const sourcePos = positions[edge.sourceLocationId];
      const targetPos = positions[edge.targetLocationId];
      if (!sourcePos || !targetPos) return [];
      const key = edge.sourceLocationId < edge.targetLocationId
        ? `${edge.sourceLocationId}:${edge.targetLocationId}`
        : `${edge.targetLocationId}:${edge.sourceLocationId}`;
      const group = groups.get(key) ?? [edge];
      const rawIndex = group.findIndex((item) => item.id === edge.id);
      const isCanonical = edge.sourceLocationId < edge.targetLocationId;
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
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const factor = event.deltaY < 0 ? 1.1 : 0.91;
    setViewport((prev) => {
      const nextZoom = Math.max(0.35, Math.min(1.85, prev.zoom * factor));
      const ratio = nextZoom / prev.zoom;
      return {
        zoom: nextZoom,
        panX: px - (px - prev.panX) * ratio,
        panY: py - (py - prev.panY) * ratio,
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
        onConnectPlaces(connecting.sourceId, connecting.dropTargetId);
      }
      setConnecting(null);
      return;
    }

    if (dragNodeRef.current) {
      const drag = dragNodeRef.current;
      dragNodeRef.current = null;
      setDraggingId(null);
      if (drag.moved) onNodeDragEnd(drag.id, drag.current);
      else onSelectNode(drag.id);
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
            const palette = getPlaceCategoryPalette(edge.category);
            const selected = edge.id === selectedEdgeId;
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
                  strokeWidth={selected ? 3.2 : 2.1}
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
          const palette = getPlaceCategoryPalette(edge.category);
          const selected = edge.id === selectedEdgeId;
          const fullLabel = edge.travelTime ? `${edge.label} · ${edge.travelTime}` : edge.label;
          return (
            <Tooltip key={`pill-${edge.id}`} content={fullLabel}>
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
          const count = connectionCounts.get(node.id) ?? 0;
          const typeText = placeTypeLabel(node.placeProfile.placeType);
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
                <Still id={node.imageId} alt={node.name} icon="mapPin" />
              </span>
              <div className={css.nodeMeta}>
                <span className={css.nodeName}>{node.name}</span>
                <span className={css.nodeSub}>{typeText}</span>
                <span className={css.nodeFoot}>{t("statsConnections", { count })}</span>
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
