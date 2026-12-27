import { z } from "zod";

export const fontFamilies = ["sans", "serif", "mono", "condensed"] as const;
export const textAligns = ["left", "center", "right"] as const;
export const textPresets = [
  "none",
  "subtitle",
  "title",
  "lowerThird",
  "badge",
  "cinematic",
  "karaoke",
  "typewriter",
  "documentarySlate",
] as const;

export const textAnimKinds = [
  "none",
  "typewriter",
  "wordPop",
  "karaoke",
  "bounce",
  "fadeWords",
] as const;

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const fraction = z.number().min(0).max(1);

export const captionWordSchema = z.strictObject({
  text: z.string().trim().min(1).max(80),
  startMs: z.number().int().min(0),
  endMs: z.number().int().min(1),
});

export type CaptionWord = z.infer<typeof captionWordSchema>;

export const textStyleSchema = z.strictObject({
  font: z.enum(fontFamilies).default("sans"),
  bold: z.boolean().default(true),
  size: z.number().min(0.02).max(0.2).default(0.047),
  color: hexColor.default("#ffffff"),
  strokeColor: hexColor.default("#000000"),
  strokeWidth: z.number().min(0).max(0.2).default(0.07),
  bgColor: hexColor.nullable().default(null),
  bgOpacity: fraction.default(0.65),
  bgRadius: z.number().min(0).max(40).default(8),
  bgPadding: z.number().min(0).max(48).default(12),
  shadowColor: hexColor.default("#000000"),
  shadowBlur: z.number().min(0).max(32).default(0),
  shadowOffsetX: z.number().min(-24).max(24).default(0),
  shadowOffsetY: z.number().min(-24).max(24).default(2),
  letterSpacing: z.number().min(-4).max(20).default(0),
  lineHeight: z.number().min(0.9).max(2.2).default(1.24),
  textAnim: z.enum(textAnimKinds).default("none"),
  highlightColor: hexColor.default("#d6b56e"),
  align: z.enum(textAligns).default("center"),
  preset: z.enum(textPresets).default("none"),
});

export type FontFamily = (typeof fontFamilies)[number];
export type TextAlign = (typeof textAligns)[number];
export type TextPreset = (typeof textPresets)[number];
export type TextAnimKind = (typeof textAnimKinds)[number];
export type TextStyle = z.infer<typeof textStyleSchema>;

export function defaultTextStyle(): TextStyle {
  return {
    font: "sans",
    bold: true,
    size: 0.047,
    color: "#ffffff",
    strokeColor: "#000000",
    strokeWidth: 0.07,
    bgColor: null,
    bgOpacity: 0.65,
    bgRadius: 8,
    bgPadding: 12,
    shadowColor: "#000000",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 2,
    letterSpacing: 0,
    lineHeight: 1.24,
    textAnim: "none",
    highlightColor: "#d6b56e",
    align: "center",
    preset: "none",
  };
}

export type TextPresetSpec = {
  id: Exclude<TextPreset, "none">;
  track: "T1" | "C1";
  x: number;
  y: number;
  style: TextStyle;
};

const base = defaultTextStyle();

export const TEXT_PRESETS: readonly TextPresetSpec[] = [
  {
    id: "title",
    track: "T1",
    x: 0,
    y: 0,
    style: {
      ...base,
      font: "serif", bold: true, size: 0.09, color: "#f6f4ed",
      strokeColor: "#141917", strokeWidth: 0.05, bgColor: null, bgOpacity: 0.65,
      shadowBlur: 8, shadowOffsetY: 4, align: "center", preset: "title",
    },
  },
  {
    id: "lowerThird",
    track: "T1",
    x: -0.22,
    y: 0.34,
    style: {
      ...base,
      font: "sans", bold: true, size: 0.046, color: "#f6f4ed",
      strokeColor: "#000000", strokeWidth: 0, bgColor: "#17251c", bgOpacity: 0.88,
      bgRadius: 8, align: "left", preset: "lowerThird",
    },
  },
  {
    id: "badge",
    track: "T1",
    x: 0,
    y: -0.35,
    style: {
      ...base,
      font: "condensed", bold: true, size: 0.044, color: "#17251c",
      strokeColor: "#000000", strokeWidth: 0, bgColor: "#d4b06a", bgOpacity: 0.96,
      bgRadius: 6, align: "center", preset: "badge",
    },
  },
  {
    id: "cinematic",
    track: "T1",
    x: 0,
    y: 0.04,
    style: {
      ...base,
      font: "serif", bold: false, size: 0.06, color: "#f6f4ed",
      strokeColor: "#000000", strokeWidth: 0.02, bgColor: null, bgOpacity: 0.5,
      letterSpacing: 3, align: "center", preset: "cinematic",
    },
  },
  {
    id: "subtitle",
    track: "C1",
    x: 0,
    y: 0,
    style: {
      ...base,
      font: "sans", bold: true, size: 0.047, color: "#ffffff",
      strokeColor: "#000000", strokeWidth: 0.05, bgColor: "#000000", bgOpacity: 0.72,
      bgRadius: 8, align: "center", preset: "subtitle",
    },
  },
  {
    id: "karaoke",
    track: "C1",
    x: 0,
    y: 0,
    style: {
      ...base,
      font: "sans", bold: true, size: 0.056, color: "#f6f4ed",
      strokeColor: "#10251f", strokeWidth: 0.09, bgColor: "#10251f", bgOpacity: 0.65,
      bgRadius: 10, shadowBlur: 6, shadowOffsetY: 3, textAnim: "karaoke",
      highlightColor: "#d6b56e", align: "center", preset: "karaoke",
    },
  },
  {
    id: "typewriter",
    track: "T1",
    x: 0,
    y: 0.25,
    style: {
      ...base,
      font: "mono", bold: true, size: 0.045, color: "#f1ede0",
      strokeColor: "#000000", strokeWidth: 0.02, bgColor: "#14181a", bgOpacity: 0.84,
      bgRadius: 6, textAnim: "typewriter", align: "left", preset: "typewriter",
    },
  },
  {
    id: "documentarySlate",
    track: "T1",
    x: -0.24,
    y: 0.32,
    style: {
      ...base,
      font: "condensed", bold: true, size: 0.048, color: "#f1ede0",
      strokeColor: "#000000", strokeWidth: 0, bgColor: "#10251f", bgOpacity: 0.9,
      bgRadius: 4, letterSpacing: 1.5, align: "left", preset: "documentarySlate",
    },
  },
];

export function getTextPresetStyle(preset: TextPreset): TextStyle {
  if (preset === "none") return defaultTextStyle();
  const found = TEXT_PRESETS.find((spec) => spec.id === preset);
  return found ? { ...found.style } : defaultTextStyle();
}

export function cssFontFamily(font: FontFamily): string {
  switch (font) {
    case "serif": return "Georgia, 'DejaVu Serif', serif";
    case "mono": return "'DejaVu Sans Mono', ui-monospace, monospace";
    case "condensed": return "'DejaVu Sans Condensed', 'Arial Narrow', sans-serif";
    default: return "'DejaVu Sans', sans-serif";
  }
}

export function serverFontPath(font: FontFamily, bold: boolean): string {
  const dir = "/usr/share/fonts/truetype/dejavu";
  switch (font) {
    case "serif": return `${dir}/${bold ? "DejaVuSerif-Bold.ttf" : "DejaVuSerif.ttf"}`;
    case "mono": return `${dir}/${bold ? "DejaVuSansMono-Bold.ttf" : "DejaVuSansMono.ttf"}`;
    case "condensed": return `${dir}/${bold ? "DejaVuSansCondensed-Bold.ttf" : "DejaVuSansCondensed.ttf"}`;
    default: return `${dir}/${bold ? "DejaVuSans-Bold.ttf" : "DejaVuSans.ttf"}`;
  }
}

export function textLayout(
  text: string,
  style: TextStyle,
  width: number,
  height: number,
  mode: "caption" | "title",
) {
  const charWidthFactor = style.font === "condensed" ? 0.52 : style.font === "mono" ? 0.64 : 0.61;
  const lineRatio = style.lineHeight ?? 1.24;
  let fontSize = Math.max(10, Math.round(height * style.size));
  let lines: string[];
  let lineHeight: number;
  do {
    const limit = Math.max(1, Math.floor(width * 0.86 / (fontSize * charWidthFactor)));
    lines = [];
    for (const paragraph of text.trim().split(/\r?\n/)) {
      let line = "";
      for (const word of paragraph.trim().split(/\s+/)) {
        if (line && line.length + word.length + 1 > limit) {
          lines.push(line);
          line = "";
        }
        for (const char of (line ? " " : "") + word) {
          if (line.length >= limit) {
            lines.push(line);
            line = "";
          }
          line += char;
        }
      }
      if (line) lines.push(line);
    }
    lineHeight = Math.round(fontSize * lineRatio);
    const maxHeight = mode === "caption" ? height * 0.55 : height * 0.8;
    if (lines.length * lineHeight <= maxHeight || fontSize <= 8) break;
    fontSize = Math.floor(fontSize * 0.9);
  } while (true);

  const longest = lines.reduce((max, line) => Math.max(max, line.length), 1);
  const padX = Math.max(Math.round(fontSize * 0.42), Math.round((style.bgPadding ?? 12) * (height / 720)));
  const padY = Math.max(Math.round(fontSize * 0.24), Math.round((style.bgPadding ?? 12) * 0.6 * (height / 720)));
  const blockWidth = Math.min(Math.round(width * 0.92), Math.round(longest * fontSize * charWidthFactor) + padX * 2);
  const blockHeight = lines.length * lineHeight + padY * 2;
  const firstBaseline = mode === "caption"
    ? Math.round(height * 0.92) - (lines.length - 1) * lineHeight
    : Math.round((height - lines.length * lineHeight) / 2 + fontSize * 0.85);
  return { lines, fontSize, lineHeight, firstBaseline, padX, padY, blockWidth, blockHeight };
}

function escapeXml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * Determines whether a text/caption clip benefits from Sharp SVG→PNG rasterization
 * (rounded backgrounds, shadows, letter-spacing, or word highlight styling).
 */
export function needsRichTextRaster(style: TextStyle): boolean {
  return Boolean(
    style.shadowBlur > 0
    || Math.abs(style.letterSpacing) > 0.2
    || (style.bgColor && style.bgRadius > 0)
    || style.textAnim !== "none",
  );
}

export function textAnimationState(text: string, style: TextStyle, elapsed: number, duration: number) {
  const progress = Math.max(0, Math.min(1, elapsed / Math.max(1, duration * 0.85)));
  const visibleChars = style.textAnim === "typewriter" ? Math.max(1, Math.ceil(text.length * progress)) : text.length;
  const alpha = style.textAnim === "fadeWords" ? Math.max(0.15, Math.min(1, elapsed / Math.max(1, Math.min(450, duration * 0.4)))) : 1;
  const bounce = style.textAnim === "bounce" ? Math.sin(Math.max(0, Math.min(1, elapsed / Math.max(1, Math.min(450, duration)))) * Math.PI) * -0.25 : 0;
  return { visibleChars, alpha, bounce };
}

/**
 * Generates an RGBA SVG overlay for styled titles/captions with rounded boxes, shadows,
 * letter-spacing, and optional active karaoke word highlighting.
 */
export function renderStyledTextSvg(
  text: string,
  style: TextStyle,
  width: number,
  height: number,
  mode: "caption" | "title",
  options?: { activeWordIndex?: number; visibleChars?: number; alpha?: number; bounce?: number },
): string {
  const displayText = options?.visibleChars !== undefined
    ? text.slice(0, Math.max(1, options.visibleChars))
    : text;
  const layout = textLayout(displayText || " ", style, width, height, mode);
  const family = cssFontFamily(style.font).replaceAll("'", "");
  const weight = style.bold ? "700" : "400";
  const anchor = style.align === "left" ? "start" : style.align === "right" ? "end" : "middle";
  const boxX = Math.round((width - layout.blockWidth) / 2);
  const boxTop = Math.round(layout.firstBaseline - layout.fontSize * 0.88 - layout.padY);
  const textX = style.align === "left"
    ? boxX + layout.padX
    : style.align === "right"
      ? boxX + layout.blockWidth - layout.padX
      : Math.round(width / 2);
  const strokeW = Math.round(layout.fontSize * style.strokeWidth);
  const radius = Math.min(Math.round(layout.blockHeight / 2), Math.round((style.bgRadius ?? 8) * (height / 720)));

  const defs: string[] = [];
  if (style.shadowBlur > 0) {
    defs.push(
      `<filter id="txtShadow" x="-20%" y="-20%" width="140%" height="140%">`,
      `<feDropShadow dx="${style.shadowOffsetX}" dy="${style.shadowOffsetY}" stdDeviation="${(style.shadowBlur / 2).toFixed(1)}" flood-color="${style.shadowColor}" flood-opacity="0.72" />`,
      `</filter>`,
    );
  }

  let wordCursor = 0;
  const linesMarkup = layout.lines.map((line, lineIdx) => {
    const y = layout.firstBaseline + lineIdx * layout.lineHeight + (options?.bounce ?? 0) * layout.fontSize;
    const words = line.split(" ");
    const content = options?.activeWordIndex !== undefined
      ? words.map((word, wIdx) => {
          const globalIdx = wordCursor++;
          const isActive = globalIdx === options.activeWordIndex;
          const fill = isActive ? style.highlightColor : style.color;
          const prefix = wIdx > 0 ? " " : "";
          return `${prefix}<tspan fill="${fill}">${escapeXml(word)}</tspan>`;
        }).join("")
      : escapeXml(line);

    return `<text x="${textX}" y="${y}" text-anchor="${anchor}" font-family="${family}" font-size="${layout.fontSize}" font-weight="${weight}" letter-spacing="${style.letterSpacing}" fill="${style.color}"${strokeW > 0 ? ` stroke="${style.strokeColor}" stroke-width="${strokeW}" paint-order="stroke fill" stroke-linejoin="round"` : ""}${style.shadowBlur > 0 ? ' filter="url(#txtShadow)"' : ""}>${content}</text>`;
  }).join("");

  const bgRect = style.bgColor
    ? `<rect x="${boxX}" y="${boxTop}" width="${layout.blockWidth}" height="${layout.blockHeight}" rx="${radius}" ry="${radius}" fill="${style.bgColor}" fill-opacity="${style.bgOpacity.toFixed(2)}" />`
    : "";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    defs.length ? `<defs>${defs.join("")}</defs>` : "",
    `<g opacity="${options?.alpha ?? 1}">`,
    bgRect,
    linesMarkup,
    "</g>",
    "</svg>",
  ].join("");
}
