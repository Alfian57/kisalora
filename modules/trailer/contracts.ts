import { z } from "zod";
import { trailerModes, trailerPresets, type TrailerMode, type TrailerPreset } from "@/db/schema";

export { trailerModes, trailerPresets, type TrailerMode, type TrailerPreset };

export const trailerAspectRatios = ["9:16", "16:9", "1:1"] as const;
export type TrailerAspectRatio = (typeof trailerAspectRatios)[number];

export const trailerGenerateInput = z.strictObject({
  title: z.string().trim().min(2).max(120).optional(),
  mode: z.enum(trailerModes).default("remix_existing"),
  preset: z.enum(trailerPresets).default("higgsfield_hype"),
  aspectRatio: z.enum(trailerAspectRatios).default("9:16"),
  targetDurationSec: z.number().int().min(10).max(60).default(15),
  tagline: z.string().trim().max(160).default(""),
  ctaText: z.string().trim().max(80).default(""),
  sourceStoryId: z.uuid().nullable().optional(),
  language: z.enum(["en", "id"]).default("en"),
  autoMode: z.boolean().default(true),
  includeKineticTitles: z.boolean().default(true),
  selectedAssetIds: z.array(z.uuid()).max(24).optional(),
});

export type TrailerGenerateInput = z.infer<typeof trailerGenerateInput>;

export type TrailerPresetProfile = {
  code: TrailerPreset;
  labelEn: string;
  labelId: string;
  descriptionEn: string;
  descriptionId: string;
  cutMinMs: number;
  cutMaxMs: number;
  defaultDurationSec: number;
  defaultAspectRatio: TrailerAspectRatio;
  accentColor: string;
  contrastBoost: number;
  saturationBoost: number;
};

export const TRAILER_PRESET_CATALOG: readonly TrailerPresetProfile[] = [
  {
    code: "higgsfield_hype",
    labelEn: "Higgsfield Hype Ad",
    labelId: "Iklan Hype ala Higgsfield",
    descriptionEn: "Ultra-fast 0.7s–1.4s whip-cuts, punchy zoom bursts, bold kinetic headlines & explosive CTA.",
    descriptionId: "Potongan super cepat 0,7–1,4 dtk, zoom hentak, tipografi kinetik tegas & CTA kuat.",
    cutMinMs: 700,
    cutMaxMs: 1400,
    defaultDurationSec: 15,
    defaultAspectRatio: "9:16",
    accentColor: "#DFBE78",
    contrastBoost: 0.16,
    saturationBoost: 0.18,
  },
  {
    code: "viral_social_reel",
    labelEn: "Viral Social Reel / TikTok",
    labelId: "Reel / TikTok Viral",
    descriptionEn: "2-second thumb-stopper hook, rhythmic 1.0s–1.8s vertical cuts, high-energy captions.",
    descriptionId: "Hook 2 detik penahan scroll, potongan vertikal 1,0–1,8 dtk ritmis & teks mencolok.",
    cutMinMs: 950,
    cutMaxMs: 1750,
    defaultDurationSec: 20,
    defaultAspectRatio: "9:16",
    accentColor: "#8EC4A0",
    contrastBoost: 0.12,
    saturationBoost: 0.15,
  },
  {
    code: "cinematic_teaser",
    labelEn: "Cinematic Teaser Trailer",
    labelId: "Teaser Trailer Sinematik",
    descriptionEn: "Atmospheric tension build accelerating into rapid 0.9s–2.0s montage and dramatic title card.",
    descriptionId: "Membangun ketegangan atmosferik lalu dipercepat ke montase 0,9–2,0 dtk dan judul dramatis.",
    cutMinMs: 900,
    cutMaxMs: 2000,
    defaultDurationSec: 30,
    defaultAspectRatio: "16:9",
    accentColor: "#DFBE78",
    contrastBoost: 0.14,
    saturationBoost: 0.08,
  },
  {
    code: "product_promo_ad",
    labelEn: "Product / Launch Commercial",
    labelId: "Iklan Promo / Peluncuran",
    descriptionEn: "Hook → Problem → Showcase rapid cuts → Feature punchlines → Clean brand CTA card.",
    descriptionId: "Hook → Masalah → Pamer fitur potongan cepat → Punchline → Kartu CTA bersih.",
    cutMinMs: 1000,
    cutMaxMs: 1900,
    defaultDurationSec: 20,
    defaultAspectRatio: "1:1",
    accentColor: "#F1EFE7",
    contrastBoost: 0.1,
    saturationBoost: 0.12,
  },
] as const;

export const TRAILER_PRESET_MAP = new Map<TrailerPreset, TrailerPresetProfile>(
  TRAILER_PRESET_CATALOG.map((p) => [p.code, p]),
);
