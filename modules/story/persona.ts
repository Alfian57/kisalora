import { z } from "zod";
import {
  DEFAULT_SPECTRUM_AXES_EN,
  DEFAULT_SPECTRUM_AXES_ID,
  type CustomSpectrumAxis,
} from "@/modules/universe/creative-config";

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

export const personaCustomAxisSchema = z.strictObject({
  id: z.string().trim().min(1).max(48),
  leftLabel: z.string().trim().min(1).max(48),
  rightLabel: z.string().trim().min(1).max(48),
  value: axisScore.default(50),
});

export const personaCustomFieldSchema = z.strictObject({
  id: z.string().trim().min(1).max(48),
  label: z.string().trim().min(1).max(60),
  value: mediumText.default(""),
});

export const personaCustomTraitGroupSchema = z.strictObject({
  id: z.string().trim().min(1).max(48),
  label: z.string().trim().min(1).max(60),
  items: tagList.default([]),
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
  customSpectrum: z.array(personaCustomAxisSchema).max(16).default([]),
  customFields: z.array(personaCustomFieldSchema).max(20).default([]),
  customTraitGroups: z.array(personaCustomTraitGroupSchema).max(12).default([]),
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
export type PersonaCustomAxis = z.infer<typeof personaCustomAxisSchema>;
export type PersonaCustomField = z.infer<typeof personaCustomFieldSchema>;
export type PersonaCustomTraitGroup = z.infer<typeof personaCustomTraitGroupSchema>;

export type CharacterPersona = {
  archetype?: string;
  summary?: string;
  motto?: string;
  coreValues?: string[];
  strengths?: string[];
  flaws?: string[];
  quirks?: string[];
  spectrum?: PersonaSpectrum;
  customSpectrum?: PersonaCustomAxis[];
  customFields?: PersonaCustomField[];
  customTraitGroups?: PersonaCustomTraitGroup[];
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
  customSpectrum: PersonaCustomAxis[];
  customFields: PersonaCustomField[];
  customTraitGroups: PersonaCustomTraitGroup[];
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

export type PersonaUpdateInput = z.input<typeof personaUpdateInput>;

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
    customSpectrum: [],
    customFields: [],
    customTraitGroups: [],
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

  const seenAxes = new Set<string>();
  const customSpectrum: PersonaCustomAxis[] = [];
  for (const axis of raw.customSpectrum ?? []) {
    const id = axis.id?.trim().slice(0, 48);
    const leftLabel = axis.leftLabel?.trim().slice(0, 48);
    const rightLabel = axis.rightLabel?.trim().slice(0, 48);
    if (!id || !leftLabel || !rightLabel || seenAxes.has(id)) continue;
    seenAxes.add(id);
    customSpectrum.push({ id, leftLabel, rightLabel, value: clampAxis(axis.value) });
    if (customSpectrum.length >= 16) break;
  }

  const customFields: PersonaCustomField[] = [];
  for (const field of raw.customFields ?? []) {
    const id = field.id?.trim().slice(0, 48);
    const label = field.label?.trim().slice(0, 60);
    if (!id || !label) continue;
    customFields.push({ id, label, value: field.value?.trim().slice(0, 1200) ?? "" });
    if (customFields.length >= 20) break;
  }

  const customTraitGroups: PersonaCustomTraitGroup[] = [];
  for (const group of raw.customTraitGroups ?? []) {
    const id = group.id?.trim().slice(0, 48);
    const label = group.label?.trim().slice(0, 60);
    if (!id || !label) continue;
    customTraitGroups.push({ id, label, items: cleanTags(group.items) });
    if (customTraitGroups.length >= 12) break;
  }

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
    customSpectrum,
    customFields,
    customTraitGroups,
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

/**
 * Resolves the active personality spectrum axes for a character:
 * 1. Uses character's own `customSpectrum` if customized;
 * 2. Otherwise inherits universe-level `personaSpectrumAxes` (seeding scores from legacy keys if matching);
 * 3. Otherwise falls back to localized 5 standard axes with legacy scores.
 */
export function resolveEffectiveSpectrum(
  persona: NormalizedCharacterPersona,
  universeAxes?: readonly CustomSpectrumAxis[] | null,
  locale: string = "en",
): PersonaCustomAxis[] {
  if (persona.customSpectrum.length > 0) {
    return persona.customSpectrum;
  }
  const defaults = universeAxes && universeAxes.length > 0
    ? universeAxes
    : (locale === "id" ? DEFAULT_SPECTRUM_AXES_ID : DEFAULT_SPECTRUM_AXES_EN);
  return defaults.map((axis) => {
    const legacyKey = spectrumAxes.find((k) => k === axis.id);
    return {
      id: axis.id,
      leftLabel: axis.leftLabel,
      rightLabel: axis.rightLabel,
      value: legacyKey ? persona.spectrum[legacyKey] : clampAxis(axis.defaultValue),
    };
  });
}

export function hasPersonaDetails(persona: NormalizedCharacterPersona): boolean {
  if (
    persona.archetype || persona.summary || persona.motto || persona.motivations ||
    persona.goals || persona.fears || persona.internalConflict || persona.greatestSecret ||
    persona.speechStyle || persona.voiceTone || persona.backstory
  ) return true;
  if (
    persona.coreValues.length || persona.strengths.length ||
    persona.flaws.length || persona.quirks.length || persona.arcs.length ||
    persona.customFields.some((f) => Boolean(f.value)) ||
    persona.customTraitGroups.some((g) => g.items.length > 0)
  ) return true;
  if (persona.customSpectrum.length > 0) return true;
  return spectrumAxes.some((axis) => persona.spectrum[axis] !== 50);
}
