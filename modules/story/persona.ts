import { z } from "zod";

export const spectrumAxes = [
  "introvertExtrovert",
  "rationalEmotional",
  "cautiousImpulsive",
  "altruisticSelfish",
  "lawfulRebellious",
] as const;

export type SpectrumAxis = (typeof spectrumAxes)[number];

const shortText = z.string().trim().max(240);
const mediumText = z.string().trim().max(1200);
const longText = z.string().trim().max(6000);
const tagList = z.array(z.string().trim().min(1).max(60)).max(20);
const axisScore = z.number().int().min(0).max(100);

export const personaSpectrumSchema = z.strictObject({
  introvertExtrovert: axisScore,
  rationalEmotional: axisScore,
  cautiousImpulsive: axisScore,
  altruisticSelfish: axisScore,
  lawfulRebellious: axisScore,
});

export const characterArcSchema = z.strictObject({
  storyId: z.uuid(),
  startingState: z.string().trim().max(600).default(""),
  turningPoint: z.string().trim().max(600).default(""),
  endingState: z.string().trim().max(600).default(""),
});

export const characterPersonaSchema = z.strictObject({
  archetype: shortText.default(""),
  summary: mediumText.default(""),
  motto: shortText.default(""),
  coreValues: tagList.default([]),
  strengths: tagList.default([]),
  flaws: tagList.default([]),
  quirks: tagList.default([]),
  spectrum: personaSpectrumSchema.optional(),
  motivations: mediumText.default(""),
  goals: mediumText.default(""),
  fears: mediumText.default(""),
  internalConflict: mediumText.default(""),
  greatestSecret: mediumText.default(""),
  speechStyle: mediumText.default(""),
  voiceTone: shortText.default(""),
  backstory: longText.default(""),
  arcs: z.array(characterArcSchema).max(100)
    .refine((rows) => new Set(rows.map((row) => row.storyId)).size === rows.length, {
      message: "Duplicate episode arc",
    })
    .default([]),
});

export type CharacterArc = z.infer<typeof characterArcSchema>;
export type PersonaSpectrum = z.infer<typeof personaSpectrumSchema>;

export type CharacterPersona = {
  archetype?: string;
  summary?: string;
  motto?: string;
  coreValues?: string[];
  strengths?: string[];
  flaws?: string[];
  quirks?: string[];
  spectrum?: PersonaSpectrum;
  motivations?: string;
  goals?: string;
  fears?: string;
  internalConflict?: string;
  greatestSecret?: string;
  speechStyle?: string;
  voiceTone?: string;
  backstory?: string;
  arcs?: CharacterArc[];
};

export type NormalizedCharacterPersona = {
  archetype: string;
  summary: string;
  motto: string;
  coreValues: string[];
  strengths: string[];
  flaws: string[];
  quirks: string[];
  spectrum: PersonaSpectrum;
  motivations: string;
  goals: string;
  fears: string;
  internalConflict: string;
  greatestSecret: string;
  speechStyle: string;
  voiceTone: string;
  backstory: string;
  arcs: CharacterArc[];
};

export const personaUpdateInput = z.strictObject({
  revision: z.number().int().positive(),
  persona: characterPersonaSchema,
});

export type PersonaUpdateInput = z.infer<typeof personaUpdateInput>;

export function defaultCharacterPersona(): NormalizedCharacterPersona {
  return {
    archetype: "",
    summary: "",
    motto: "",
    coreValues: [],
    strengths: [],
    flaws: [],
    quirks: [],
    spectrum: {
      introvertExtrovert: 50,
      rationalEmotional: 50,
      cautiousImpulsive: 50,
      altruisticSelfish: 50,
      lawfulRebellious: 50,
    },
    motivations: "",
    goals: "",
    fears: "",
    internalConflict: "",
    greatestSecret: "",
    speechStyle: "",
    voiceTone: "",
    backstory: "",
    arcs: [],
  };
}

function clampAxis(value: number | undefined): number {
  if (typeof value !== "number" || Number.isNaN(value)) return 50;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function cleanTags(list: string[] | undefined): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed.slice(0, 60));
    if (out.length >= 20) break;
  }
  return out;
}

export function normalizeCharacterPersona(raw?: CharacterPersona | null): NormalizedCharacterPersona {
  const base = defaultCharacterPersona();
  if (!raw) return base;
  return {
    archetype: raw.archetype?.trim() ?? "",
    summary: raw.summary?.trim() ?? "",
    motto: raw.motto?.trim() ?? "",
    coreValues: cleanTags(raw.coreValues),
    strengths: cleanTags(raw.strengths),
    flaws: cleanTags(raw.flaws),
    quirks: cleanTags(raw.quirks),
    spectrum: {
      introvertExtrovert: clampAxis(raw.spectrum?.introvertExtrovert),
      rationalEmotional: clampAxis(raw.spectrum?.rationalEmotional),
      cautiousImpulsive: clampAxis(raw.spectrum?.cautiousImpulsive),
      altruisticSelfish: clampAxis(raw.spectrum?.altruisticSelfish),
      lawfulRebellious: clampAxis(raw.spectrum?.lawfulRebellious),
    },
    motivations: raw.motivations?.trim() ?? "",
    goals: raw.goals?.trim() ?? "",
    fears: raw.fears?.trim() ?? "",
    internalConflict: raw.internalConflict?.trim() ?? "",
    greatestSecret: raw.greatestSecret?.trim() ?? "",
    speechStyle: raw.speechStyle?.trim() ?? "",
    voiceTone: raw.voiceTone?.trim() ?? "",
    backstory: raw.backstory?.trim() ?? "",
    arcs: Array.isArray(raw.arcs)
      ? raw.arcs.map((arc) => ({
          storyId: arc.storyId,
          startingState: arc.startingState?.trim() ?? "",
          turningPoint: arc.turningPoint?.trim() ?? "",
          endingState: arc.endingState?.trim() ?? "",
        }))
      : [],
  };
}

export function hasPersonaDetails(persona: NormalizedCharacterPersona): boolean {
  if (
    persona.archetype || persona.summary || persona.motto || persona.motivations ||
    persona.goals || persona.fears || persona.internalConflict || persona.greatestSecret ||
    persona.speechStyle || persona.voiceTone || persona.backstory
  ) return true;
  if (
    persona.coreValues.length || persona.strengths.length ||
    persona.flaws.length || persona.quirks.length || persona.arcs.length
  ) return true;
  return spectrumAxes.some((axis) => persona.spectrum[axis] !== 50);
}
