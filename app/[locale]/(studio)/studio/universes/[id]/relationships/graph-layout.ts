import type { GraphCharacterNode, RelationshipItem } from "@/modules/story/relationship-contracts";

export const NODE_WIDTH = 224;
export const NODE_HEIGHT = 82;

export type NodePoint = { x: number; y: number };
export type PositionMap = Record<string, NodePoint>;

export function computeInitialPositions(nodes: GraphCharacterNode[]): PositionMap {
  const positions: PositionMap = {};
  const missing: GraphCharacterNode[] = [];

  for (const node of nodes) {
    if (node.graphX !== null && node.graphY !== null) {
      positions[node.id] = { x: node.graphX, y: node.graphY };
    } else {
      missing.push(node);
    }
  }

  if (!missing.length) return positions;

  const total = nodes.length;
  const radius = Math.max(210, Math.min(460, total * 56));
  const centerX = 480;
  const centerY = 300;

  missing.forEach((node, idx) => {
    const angle = (2 * Math.PI * idx) / Math.max(1, missing.length) - Math.PI / 2;
    const x = Math.round(centerX + Math.cos(angle) * radius - NODE_WIDTH / 2);
    const y = Math.round(centerY + Math.sin(angle) * radius - NODE_HEIGHT / 2);
    positions[node.id] = { x, y };
  });

  return positions;
}

export function computeAutoLayout(nodes: GraphCharacterNode[], edges: RelationshipItem[]): PositionMap {
  const positions: PositionMap = {};
  if (!nodes.length) return positions;
  if (nodes.length === 1) {
    positions[nodes[0].id] = { x: 360, y: 240 };
    return positions;
  }

  const degree = new Map<string, number>();
  for (const node of nodes) degree.set(node.id, 0);
  for (const edge of edges) {
    degree.set(edge.sourceCharacterId, (degree.get(edge.sourceCharacterId) ?? 0) + 1);
    degree.set(edge.targetCharacterId, (degree.get(edge.targetCharacterId) ?? 0) + 1);
  }

  const sorted = [...nodes].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0));
  const centerX = 500;
  const centerY = 320;

  if (sorted.length >= 5 && (degree.get(sorted[0].id) ?? 0) >= 2) {
    const [hub, ...ring] = sorted;
    positions[hub.id] = { x: Math.round(centerX - NODE_WIDTH / 2), y: Math.round(centerY - NODE_HEIGHT / 2) };
    const radiusX = Math.max(290, ring.length * 52);
    const radiusY = Math.max(210, ring.length * 36);
    ring.forEach((node, index) => {
      const angle = (2 * Math.PI * index) / ring.length - Math.PI / 2;
      positions[node.id] = {
        x: Math.round(centerX + Math.cos(angle) * radiusX - NODE_WIDTH / 2),
        y: Math.round(centerY + Math.sin(angle) * radiusY - NODE_HEIGHT / 2),
      };
    });
    return positions;
  }

  const radiusX = Math.max(240, sorted.length * 64);
  const radiusY = Math.max(175, sorted.length * 42);
  sorted.forEach((node, index) => {
    const angle = (2 * Math.PI * index) / sorted.length - Math.PI / 2;
    positions[node.id] = {
      x: Math.round(centerX + Math.cos(angle) * radiusX - NODE_WIDTH / 2),
      y: Math.round(centerY + Math.sin(angle) * radiusY - NODE_HEIGHT / 2),
    };
  });
  return positions;
}

function borderIntersection(center: NodePoint, toward: NodePoint, pad = 6): NodePoint {
  const dx = toward.x - center.x;
  const dy = toward.y - center.y;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return center;
  const halfW = NODE_WIDTH / 2 + pad;
  const halfH = NODE_HEIGHT / 2 + pad;
  const scale = Math.min(
    Math.abs(dx) > 0.001 ? halfW / Math.abs(dx) : Number.POSITIVE_INFINITY,
    Math.abs(dy) > 0.001 ? halfH / Math.abs(dy) : Number.POSITIVE_INFINITY,
  );
  return { x: center.x + dx * scale, y: center.y + dy * scale };
}

export type EdgeCurve = {
  path: string;
  labelX: number;
  labelY: number;
  start: NodePoint;
  end: NodePoint;
  control: NodePoint;
};

export function computeEdgeCurve(
  sourcePos: NodePoint,
  targetPos: NodePoint,
  parallelIndex: number,
  parallelCount: number,
): EdgeCurve {
  const sc = { x: sourcePos.x + NODE_WIDTH / 2, y: sourcePos.y + NODE_HEIGHT / 2 };
  const tc = { x: targetPos.x + NODE_WIDTH / 2, y: targetPos.y + NODE_HEIGHT / 2 };
  const dx = tc.x - sc.x;
  const dy = tc.y - sc.y;
  const length = Math.hypot(dx, dy) || 1;
  const nx = -dy / length;
  const ny = dx / length;

  const spread = parallelCount > 1 ? (parallelIndex - (parallelCount - 1) / 2) * 58 : 0;
  const bend = parallelCount === 1 ? Math.min(26, length * 0.06) : spread;

  const midX = (sc.x + tc.x) / 2;
  const midY = (sc.y + tc.y) / 2;
  const control = { x: midX + nx * bend, y: midY + ny * bend };

  const start = borderIntersection(sc, control, 6);
  const end = borderIntersection(tc, control, 10);

  // Midpoint on quadratic Bezier at t = 0.5
  const labelX = 0.25 * start.x + 0.5 * control.x + 0.25 * end.x;
  const labelY = 0.25 * start.y + 0.5 * control.y + 0.25 * end.y;

  return {
    path: `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} Q ${control.x.toFixed(1)} ${control.y.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`,
    labelX,
    labelY,
    start,
    end,
    control,
  };
}

export function arrowHeadPoints(tip: NodePoint, from: NodePoint, size = 9): string {
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const wing = 0.48;
  const x1 = tip.x - size * Math.cos(angle - wing);
  const y1 = tip.y - size * Math.sin(angle - wing);
  const x2 = tip.x - size * Math.cos(angle + wing);
  const y2 = tip.y - size * Math.sin(angle + wing);
  return `${tip.x.toFixed(1)},${tip.y.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
}

export function computeFitView(
  positions: PositionMap,
  nodeIds: string[],
  viewportWidth: number,
  viewportHeight: number,
): { panX: number; panY: number; zoom: number } {
  const points = nodeIds.map((id) => positions[id]).filter((p): p is NodePoint => !!p);
  if (!points.length || viewportWidth <= 0 || viewportHeight <= 0) {
    return { panX: 0, panY: 0, zoom: 1 };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const pt of points) {
    minX = Math.min(minX, pt.x);
    minY = Math.min(minY, pt.y);
    maxX = Math.max(maxX, pt.x + NODE_WIDTH);
    maxY = Math.max(maxY, pt.y + NODE_HEIGHT);
  }

  const padding = 72;
  const contentW = Math.max(1, maxX - minX);
  const contentH = Math.max(1, maxY - minY);
  const zoom = Math.max(0.45, Math.min(1.15, Math.min(
    (viewportWidth - padding * 2) / contentW,
    (viewportHeight - padding * 2) / contentH,
  )));
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  return {
    zoom,
    panX: viewportWidth / 2 - centerX * zoom,
    panY: viewportHeight / 2 - centerY * zoom,
  };
}
