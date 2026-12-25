import { z } from "zod";

export const maskShapes = [
  "none",
  "rect",
  "circle",
  "linear",
  "strip",
  "star",
  "heart",
] as const;

export type MaskShape = (typeof maskShapes)[number];

export const maskSchema = z.strictObject({
  shape: z.enum(maskShapes).default("none"),
  x: z.number().min(-1).max(1).default(0),
  y: z.number().min(-1).max(1).default(0),
  width: z.number().min(0.05).max(2).default(0.72),
  height: z.number().min(0.05).max(2).default(0.72),
  rotation: z.number().min(-360).max(360).default(0),
  feather: z.number().min(0).max(1).default(0),
  roundness: z.number().min(0).max(1).default(0),
  invert: z.boolean().default(false),
});

export type ClipMask = z.infer<typeof maskSchema>;

export function defaultMask(): ClipMask {
  return {
    shape: "none",
    x: 0,
    y: 0,
    width: 0.72,
    height: 0.72,
    rotation: 0,
    feather: 0,
    roundness: 0,
    invert: false,
  };
}

export function hasActiveMask(mask: ClipMask | undefined): boolean {
  return Boolean(mask && mask.shape !== "none");
}

export const chromaKeySchema = z.strictObject({
  enabled: z.boolean().default(false),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#00b140"),
  similarity: z.number().min(0.01).max(0.8).default(0.25),
  blend: z.number().min(0).max(0.5).default(0.1),
});

export type ChromaKey = z.infer<typeof chromaKeySchema>;

export function defaultChromaKey(): ChromaKey {
  return {
    enabled: false,
    color: "#00b140",
    similarity: 0.25,
    blend: 0.1,
  };
}

export const shapeKinds = [
  "arrow",
  "callout",
  "rect",
  "circle",
  "line",
  "star",
  "heart",
  "speechBubble",
  "progressBar",
  "focusFrame",
] as const;

export type ShapeKind = (typeof shapeKinds)[number];

export const shapeStyleSchema = z.strictObject({
  kind: z.enum(shapeKinds),
  fill: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#d6b56e"),
  fillOpacity: z.number().min(0).max(1).default(0.9),
  stroke: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#10251f"),
  strokeWidth: z.number().min(0).max(24).default(3),
  cornerRadius: z.number().min(0).max(100).default(12),
  progress: z.number().min(0).max(1).default(0.7),
});

export type ShapeStyle = z.infer<typeof shapeStyleSchema>;

export function defaultShapeStyle(kind: ShapeKind = "callout"): ShapeStyle {
  return {
    kind,
    fill: "#d6b56e",
    fillOpacity: kind === "focusFrame" || kind === "line" ? 0 : 0.9,
    stroke: kind === "focusFrame" || kind === "line" ? "#d6b56e" : "#10251f",
    strokeWidth: kind === "focusFrame" || kind === "line" ? 6 : 3,
    cornerRadius: 12,
    progress: 0.7,
  };
}

function starPolygonPoints(cx: number, cy: number, rx: number, ry: number): string {
  const points: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const angle = (-Math.PI / 2) + (i * Math.PI) / 5;
    const scale = i % 2 === 0 ? 1 : 0.42;
    points.push(`${(cx + Math.cos(angle) * rx * scale).toFixed(1)},${(cy + Math.sin(angle) * ry * scale).toFixed(1)}`);
  }
  return points.join(" ");
}

function heartPathD(cx: number, cy: number, w: number, h: number): string {
  const x = cx;
  const topY = cy - h * 0.22;
  const bottomY = cy + h * 0.48;
  return [
    `M ${x.toFixed(1)} ${bottomY.toFixed(1)}`,
    `C ${(x - w * 0.56).toFixed(1)} ${(cy + h * 0.14).toFixed(1)}, ${(x - w * 0.54).toFixed(1)} ${(cy - h * 0.48).toFixed(1)}, ${x.toFixed(1)} ${topY.toFixed(1)}`,
    `C ${(x + w * 0.54).toFixed(1)} ${(cy - h * 0.48).toFixed(1)}, ${(x + w * 0.56).toFixed(1)} ${(cy + h * 0.14).toFixed(1)}, ${x.toFixed(1)} ${bottomY.toFixed(1)} Z`,
  ].join(" ");
}

/**
 * Generates a crisp grayscale mask SVG (white = visible, black = hidden) with optional feathering,
 * matching Canvas2D mask geometry for Sharp PNG rasterization + FFmpeg alphamerge.
 */
export function renderMaskSvg(mask: ClipMask, width: number, height: number): string {
  const cx = width * (0.5 + mask.x * 0.5);
  const cy = height * (0.5 + mask.y * 0.5);
  const mw = Math.max(8, width * mask.width);
  const mh = Math.max(8, height * mask.height);
  const bg = mask.invert ? "#ffffff" : "#000000";
  const fg = mask.invert ? "#000000" : "#ffffff";
  const blurStd = mask.feather > 0 ? (mask.feather * Math.min(width, height) * 0.08).toFixed(2) : "0";
  const filterAttr = mask.feather > 0 ? ' filter="url(#maskFeather)"' : "";
  const transform = `rotate(${mask.rotation.toFixed(2)} ${cx.toFixed(1)} ${cy.toFixed(1)})`;

  let shapeMarkup = "";
  switch (mask.shape) {
    case "rect": {
      const rx = (mask.roundness * Math.min(mw, mh) * 0.5).toFixed(1);
      shapeMarkup = `<rect x="${(cx - mw / 2).toFixed(1)}" y="${(cy - mh / 2).toFixed(1)}" width="${mw.toFixed(1)}" height="${mh.toFixed(1)}" rx="${rx}" ry="${rx}" fill="${fg}" />`;
      break;
    }
    case "circle":
      shapeMarkup = `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${(mw / 2).toFixed(1)}" ry="${(mh / 2).toFixed(1)}" fill="${fg}" />`;
      break;
    case "linear":
      shapeMarkup = `<rect x="${(cx - width * 1.5).toFixed(1)}" y="${(cy - height * 1.5).toFixed(1)}" width="${(width * 3).toFixed(1)}" height="${(height * 1.5).toFixed(1)}" fill="${fg}" />`;
      break;
    case "strip":
      shapeMarkup = `<rect x="${(cx - width * 1.5).toFixed(1)}" y="${(cy - mh / 2).toFixed(1)}" width="${(width * 3).toFixed(1)}" height="${mh.toFixed(1)}" fill="${fg}" />`;
      break;
    case "star":
      shapeMarkup = `<polygon points="${starPolygonPoints(cx, cy, mw / 2, mh / 2)}" fill="${fg}" />`;
      break;
    case "heart":
      shapeMarkup = `<path d="${heartPathD(cx, cy, mw, mh)}" fill="${fg}" />`;
      break;
    default:
      shapeMarkup = `<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />`;
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    mask.feather > 0
      ? `<defs><filter id="maskFeather" x="-25%" y="-25%" width="150%" height="150%"><feGaussianBlur stdDeviation="${blurStd}" /></filter></defs>`
      : "",
    `<rect x="0" y="0" width="${width}" height="${height}" fill="${bg}" />`,
    `<g transform="${transform}"${filterAttr}>${shapeMarkup}</g>`,
    "</svg>",
  ].join("");
}

/**
 * Generates an RGBA SVG graphic for vector stickers & shapes, matching Canvas2D preview.
 */
export function renderVectorShapeSvg(shape: ShapeStyle, width: number, height: number): string {
  const pad = Math.max(12, shape.strokeWidth + 8);
  const w = Math.max(24, width - pad * 2);
  const h = Math.max(24, height - pad * 2);
  const cx = width / 2;
  const cy = height / 2;
  const fillAttr = `fill="${shape.fill}" fill-opacity="${shape.fillOpacity.toFixed(2)}"`;
  const strokeAttr = shape.strokeWidth > 0
    ? `stroke="${shape.stroke}" stroke-width="${shape.strokeWidth}" stroke-linejoin="round" stroke-linecap="round"`
    : 'stroke="none"';

  let body = "";
  switch (shape.kind) {
    case "rect": {
      const r = Math.min(shape.cornerRadius, Math.min(w, h) / 2);
      body = `<rect x="${pad}" y="${pad}" width="${w}" height="${h}" rx="${r}" ry="${r}" ${fillAttr} ${strokeAttr} />`;
      break;
    }
    case "circle":
      body = `<ellipse cx="${cx}" cy="${cy}" rx="${w / 2}" ry="${h / 2}" ${fillAttr} ${strokeAttr} />`;
      break;
    case "line":
      body = `<line x1="${pad}" y1="${cy}" x2="${width - pad}" y2="${cy}" stroke="${shape.stroke || shape.fill}" stroke-width="${Math.max(4, shape.strokeWidth)}" stroke-linecap="round" />`;
      break;
    case "arrow": {
      const shaftH = h * 0.34;
      const headX = pad + w * 0.62;
      const d = [
        `M ${pad} ${cy - shaftH / 2}`,
        `L ${headX} ${cy - shaftH / 2}`,
        `L ${headX} ${pad}`,
        `L ${width - pad} ${cy}`,
        `L ${headX} ${height - pad}`,
        `L ${headX} ${cy + shaftH / 2}`,
        `L ${pad} ${cy + shaftH / 2} Z`,
      ].join(" ");
      body = `<path d="${d}" ${fillAttr} ${strokeAttr} />`;
      break;
    }
    case "star":
      body = `<polygon points="${starPolygonPoints(cx, cy, w / 2, h / 2)}" ${fillAttr} ${strokeAttr} />`;
      break;
    case "heart":
      body = `<path d="${heartPathD(cx, cy, w, h)}" ${fillAttr} ${strokeAttr} />`;
      break;
    case "speechBubble": {
      const bodyH = h * 0.78;
      const r = Math.min(shape.cornerRadius, bodyH / 3);
      const bottom = pad + bodyH;
      const d = [
        `M ${pad + r} ${pad}`,
        `H ${pad + w - r}`,
        `Q ${pad + w} ${pad} ${pad + w} ${pad + r}`,
        `V ${bottom - r}`,
        `Q ${pad + w} ${bottom} ${pad + w - r} ${bottom}`,
        `H ${pad + w * 0.34}`,
        `L ${pad + w * 0.16} ${pad + h}`,
        `L ${pad + w * 0.22} ${bottom}`,
        `H ${pad + r}`,
        `Q ${pad} ${bottom} ${pad} ${bottom - r}`,
        `V ${pad + r}`,
        `Q ${pad} ${pad} ${pad + r} ${pad} Z`,
      ].join(" ");
      body = `<path d="${d}" ${fillAttr} ${strokeAttr} />`;
      break;
    }
    case "callout": {
      const r = Math.min(shape.cornerRadius, h / 4);
      const accentW = Math.max(8, Math.round(w * 0.035));
      body = [
        `<rect x="${pad}" y="${pad}" width="${w}" height="${h}" rx="${r}" ry="${r}" fill="#10251f" fill-opacity="${Math.max(0.75, shape.fillOpacity).toFixed(2)}" ${strokeAttr} />`,
        `<rect x="${pad}" y="${pad}" width="${accentW}" height="${h}" rx="${Math.min(4, r)}" fill="${shape.fill}" />`,
      ].join("");
      break;
    }
    case "progressBar": {
      const barH = Math.max(18, Math.round(h * 0.34));
      const barY = Math.round(cy - barH / 2);
      const r = Math.min(barH / 2, shape.cornerRadius);
      const fillW = Math.max(barH, Math.round(w * shape.progress));
      body = [
        `<rect x="${pad}" y="${barY}" width="${w}" height="${barH}" rx="${r}" ry="${r}" fill="#10251f" fill-opacity="0.72" ${strokeAttr} />`,
        `<rect x="${pad}" y="${barY}" width="${fillW}" height="${barH}" rx="${r}" ry="${r}" ${fillAttr} />`,
      ].join("");
      break;
    }
    case "focusFrame": {
      const corner = Math.min(w, h) * 0.22;
      const stroke = `stroke="${shape.stroke || shape.fill}" stroke-width="${Math.max(4, shape.strokeWidth)}" stroke-linecap="round" fill="none"`;
      const x1 = pad;
      const y1 = pad;
      const x2 = pad + w;
      const y2 = pad + h;
      body = [
        `<path d="M ${x1} ${y1 + corner} V ${y1} H ${x1 + corner}" ${stroke} />`,
        `<path d="M ${x2 - corner} ${y1} H ${x2} V ${y1 + corner}" ${stroke} />`,
        `<path d="M ${x1} ${y2 - corner} V ${y2} H ${x1 + corner}" ${stroke} />`,
        `<path d="M ${x2 - corner} ${y2} H ${x2} V ${y2 - corner}" ${stroke} />`,
      ].join("");
      break;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;
}
