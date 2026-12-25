import { z } from "zod";

export const filterPresets = [
  "none",
  "bw",
  "warm",
  "cool",
  "vintage",
  "cinematic",
  "vivid",
  "noir",
  "cyberpunk",
  "anime",
  "goldenHour",
  "tealOrange",
  "pastel",
  "documentary",
] as const;
export type FilterPreset = (typeof filterPresets)[number];

const signed = z.number().min(-1).max(1);
const fraction = z.number().min(0).max(1);

export const colorAdjustSchema = z.strictObject({
  brightness: signed.default(0),
  contrast: signed.default(0),
  saturation: signed.default(0),
  temperature: signed.default(0),
  exposure: signed.default(0),
  highlights: signed.default(0),
  shadows: signed.default(0),
  hue: z.number().min(-180).max(180).default(0),
  vignette: fraction.default(0),
  sharpen: fraction.default(0),
  fade: fraction.default(0),
  filter: z.enum(filterPresets).default("none"),
  filterStrength: fraction.default(1),
});

export type ColorAdjust = z.infer<typeof colorAdjustSchema>;

export function defaultColorAdjust(): ColorAdjust {
  return {
    brightness: 0,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    exposure: 0,
    highlights: 0,
    shadows: 0,
    hue: 0,
    vignette: 0,
    sharpen: 0,
    fade: 0,
    filter: "none",
    filterStrength: 1,
  };
}

type PresetProfile = {
  brightness: number;
  contrast: number;
  saturation: number;
  temperature: number;
  sepia: number;
  fade?: number;
};

const PRESET_PROFILES: Record<FilterPreset, PresetProfile> = {
  none: { brightness: 0, contrast: 0, saturation: 0, temperature: 0, sepia: 0 },
  bw: { brightness: 0, contrast: 0.14, saturation: -1, temperature: 0, sepia: 0 },
  warm: { brightness: 0.04, contrast: 0.06, saturation: 0.14, temperature: 0.55, sepia: 0.08 },
  cool: { brightness: 0, contrast: 0.08, saturation: -0.06, temperature: -0.55, sepia: 0 },
  vintage: { brightness: 0.05, contrast: -0.1, saturation: -0.25, temperature: 0.2, sepia: 0.6, fade: 0.14 },
  cinematic: { brightness: -0.02, contrast: 0.2, saturation: -0.15, temperature: -0.18, sepia: 0.06 },
  vivid: { brightness: 0.03, contrast: 0.16, saturation: 0.45, temperature: 0.08, sepia: 0 },
  noir: { brightness: -0.06, contrast: 0.42, saturation: -1, temperature: -0.1, sepia: 0 },
  cyberpunk: { brightness: -0.03, contrast: 0.28, saturation: 0.38, temperature: -0.42, sepia: 0 },
  anime: { brightness: 0.05, contrast: 0.18, saturation: 0.35, temperature: 0.12, sepia: 0 },
  goldenHour: { brightness: 0.06, contrast: 0.1, saturation: 0.22, temperature: 0.72, sepia: 0.18 },
  tealOrange: { brightness: -0.01, contrast: 0.22, saturation: 0.12, temperature: 0.28, sepia: 0.05 },
  pastel: { brightness: 0.08, contrast: -0.14, saturation: -0.18, temperature: 0.1, sepia: 0.04, fade: 0.2 },
  documentary: { brightness: 0, contrast: 0.08, saturation: -0.12, temperature: -0.05, sepia: 0 },
};

export type ResolvedColor = {
  neutral: boolean;
  /** 3x3 RGB matrix [rr, rg, rb, gr, gg, gb, br, bg, bb] for saturation, sepia, hue, and temperature */
  rgb: readonly [number, number, number, number, number, number, number, number, number];
  /** Linear contrast multiplier applied to RGB */
  contrast: number;
  /** Linear brightness offset in [-1, 1] applied after contrast */
  offset: number;
  /** Full 4x5 SVG feColorMatrix values string (20 numbers) */
  svgMatrix: string;
};

type Mat3 = [number, number, number, number, number, number, number, number, number];

function mul3(a: Mat3, b: Mat3): Mat3 {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

function hueMatrix(degrees: number): Mat3 {
  if (Math.abs(degrees) < 0.01) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const rad = (degrees * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const lr = 0.213;
  const lg = 0.715;
  const lb = 0.072;
  return [
    lr + c * (1 - lr) + s * -lr, lg + c * -lg + s * -lg, lb + c * -lb + s * (1 - lb),
    lr + c * -lr + s * 0.143, lg + c * (1 - lg) + s * 0.14, lb + c * -lb + s * -0.283,
    lr + c * -lr + s * -(1 - lr), lg + c * -lg + s * lg, lb + c * (1 - lb) + s * lb,
  ];
}

export function isNeutralColor(color: ColorAdjust): boolean {
  return color.filter === "none"
    && Math.abs(color.brightness) < 0.001
    && Math.abs(color.contrast) < 0.001
    && Math.abs(color.saturation) < 0.001
    && Math.abs(color.temperature) < 0.001
    && Math.abs(color.exposure ?? 0) < 0.001
    && Math.abs(color.highlights ?? 0) < 0.001
    && Math.abs(color.shadows ?? 0) < 0.001
    && Math.abs(color.hue ?? 0) < 0.01
    && Math.abs(color.fade ?? 0) < 0.001;
}

export function resolveColor(color: ColorAdjust): ResolvedColor {
  if (isNeutralColor(color)) {
    return {
      neutral: true,
      rgb: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      contrast: 1,
      offset: 0,
      svgMatrix: "1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0",
    };
  }
  const preset = PRESET_PROFILES[color.filter];
  const k = color.filter === "none" ? 0 : color.filterStrength;
  const expGain = Math.pow(2, (color.exposure ?? 0) * 0.65);
  const shadowsLift = (color.shadows ?? 0) * 0.14;
  const highlightsShift = (color.highlights ?? 0) * 0.12;
  const fadeLift = clamp((color.fade ?? 0) * 0.2 + (preset.fade ?? 0) * k * 0.2, 0, 0.3);

  const brightness = clamp(
    color.brightness * 0.4 + preset.brightness * k + shadowsLift + highlightsShift * 0.5,
    -0.55,
    0.55,
  );
  const rawContrast = clamp(
    (1 + color.contrast * 0.8 + preset.contrast * k + highlightsShift * 0.4 - shadowsLift * 0.3) * expGain,
    0.25,
    2.4,
  );
  const contrast = clamp(rawContrast * (1 - fadeLift * 0.5), 0.25, 2.4);
  const sat = clamp(1 + color.saturation + preset.saturation * k, 0, 2.5);
  const temp = clamp(color.temperature + preset.temperature * k, -1, 1);
  const sepia = clamp(preset.sepia * k, 0, 1);

  const lr = 0.2126;
  const lg = 0.7152;
  const lb = 0.0722;
  const invSat = 1 - sat;
  const satMat: Mat3 = [
    lr * invSat + sat, lg * invSat, lb * invSat,
    lr * invSat, lg * invSat + sat, lb * invSat,
    lr * invSat, lg * invSat, lb * invSat + sat,
  ];

  const invSep = 1 - sepia;
  const sepMat: Mat3 = [
    invSep + 0.393 * sepia, 0.769 * sepia, 0.189 * sepia,
    0.349 * sepia, invSep + 0.686 * sepia, 0.168 * sepia,
    0.272 * sepia, 0.534 * sepia, invSep + 0.131 * sepia,
  ];

  const tempMat: Mat3 = [
    1 + temp * 0.22, 0, 0,
    0, 1 + temp * 0.03, 0,
    0, 0, 1 - temp * 0.22,
  ];

  const hMat = hueMatrix(color.hue ?? 0);
  const rgb = mul3(hMat, mul3(tempMat, mul3(sepMat, satMat)));
  const offset = 0.5 * (1 - contrast) + brightness + fadeLift;

  const f = (n: number) => Number(n.toFixed(5));
  const svgMatrix = [
    f(rgb[0] * contrast), f(rgb[1] * contrast), f(rgb[2] * contrast), 0, f(offset),
    f(rgb[3] * contrast), f(rgb[4] * contrast), f(rgb[5] * contrast), 0, f(offset),
    f(rgb[6] * contrast), f(rgb[7] * contrast), f(rgb[8] * contrast), 0, f(offset),
    0, 0, 0, 1, 0,
  ].join(" ");

  return { neutral: false, rgb, contrast, offset, svgMatrix };
}
