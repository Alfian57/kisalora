import { z } from "zod";

export const fontFamilies = ["sans", "serif", "mono", "condensed"] as const;
export const textAligns = ["left", "center", "right"] as const;
export const textPresets = ["none", "subtitle", "title", "lowerThird", "badge", "cinematic"] as const;

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const fraction = z.number().min(0).max(1);

export const textStyleSchema = z.strictObject({
  font: z.enum(fontFamilies).default("sans"),
  bold: z.boolean().default(true),
  size: z.number().min(0.02).max(0.2).default(0.047),
  color: hexColor.default("#ffffff"),
  strokeColor: hexColor.default("#000000"),
  strokeWidth: z.number().min(0).max(0.2).default(0.07),
  bgColor: hexColor.nullable().default(null),
  bgOpacity: fraction.default(0.65),
  align: z.enum(textAligns).default("center"),
  preset: z.enum(textPresets).default("none"),
});

export type FontFamily = (typeof fontFamilies)[number];
export type TextAlign = (typeof textAligns)[number];
export type TextPreset = (typeof textPresets)[number];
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

export const TEXT_PRESETS: readonly TextPresetSpec[] = [
  {
    id: "title",
    track: "T1",
    x: 0,
    y: 0,
    style: {
      font: "serif", bold: true, size: 0.09, color: "#f6f4ed",
      strokeColor: "#141917", strokeWidth: 0.05, bgColor: null, bgOpacity: 0.65, align: "center", preset: "title",
    },
  },
  {
    id: "lowerThird",
    track: "T1",
    x: -0.22,
    y: 0.34,
    style: {
      font: "sans", bold: true, size: 0.046, color: "#f6f4ed",
      strokeColor: "#000000", strokeWidth: 0, bgColor: "#17251c", bgOpacity: 0.88, align: "left", preset: "lowerThird",
    },
  },
  {
    id: "badge",
    track: "T1",
    x: 0,
    y: -0.35,
    style: {
      font: "condensed", bold: true, size: 0.044, color: "#17251c",
      strokeColor: "#000000", strokeWidth: 0, bgColor: "#d4b06a", bgOpacity: 0.96, align: "center", preset: "badge",
    },
  },
  {
    id: "cinematic",
    track: "T1",
    x: 0,
    y: 0.04,
    style: {
      font: "serif", bold: false, size: 0.06, color: "#f6f4ed",
      strokeColor: "#000000", strokeWidth: 0.02, bgColor: null, bgOpacity: 0.5, align: "center", preset: "cinematic",
    },
  },
  {
    id: "subtitle",
    track: "C1",
    x: 0,
    y: 0,
    style: {
      font: "sans", bold: true, size: 0.047, color: "#ffffff",
      strokeColor: "#000000", strokeWidth: 0.05, bgColor: "#000000", bgOpacity: 0.72, align: "center", preset: "subtitle",
    },
  },
];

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
    lineHeight = Math.round(fontSize * 1.24);
    const maxHeight = mode === "caption" ? height * 0.55 : height * 0.8;
    if (lines.length * lineHeight <= maxHeight || fontSize <= 8) break;
    fontSize = Math.floor(fontSize * 0.9);
  } while (true);

  const longest = lines.reduce((max, line) => Math.max(max, line.length), 1);
  const padX = Math.round(fontSize * 0.42);
  const padY = Math.round(fontSize * 0.24);
  const blockWidth = Math.min(Math.round(width * 0.92), Math.round(longest * fontSize * charWidthFactor) + padX * 2);
  const blockHeight = lines.length * lineHeight + padY * 2;
  const firstBaseline = mode === "caption"
    ? Math.round(height * 0.92) - (lines.length - 1) * lineHeight
    : Math.round((height - lines.length * lineHeight) / 2 + fontSize * 0.85);
  return { lines, fontSize, lineHeight, firstBaseline, padX, padY, blockWidth, blockHeight };
}
