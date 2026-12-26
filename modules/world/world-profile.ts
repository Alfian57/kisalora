import { z } from "zod";
import type { BuiltInWorldRecordKind } from "./contracts";

export type { BuiltInWorldRecordKind };
export type BuiltinWorldRecordKind = BuiltInWorldRecordKind;
export type WorldRecordKind = string;

export const worldKindSectionKeys = {
  style: ["artDirection", "colorPhilosophy", "lightingRules", "cameraLanguage", "textureMaterials", "avoidList"],
  region: ["geography", "climate", "governance", "economy", "demographics", "dangers"],
  organization: ["purpose", "structure", "headquarters", "membership", "resources", "alliesRivals"],
  culture: ["valuesBeliefs", "traditions", "languageNaming", "aesthetics", "socialNorms", "cuisineDailyLife"],
  history: ["eraDate", "causes", "keyFigures", "turningPoints", "aftermath", "mythsVsTruth"],
  rule: ["coreLaw", "scope", "exceptions", "consequences", "storyImpact"],
  power: ["origin", "mechanics", "tiers", "costsLimits", "training", "taboosRisks"],
  prop: ["appearanceMaterial", "originMaker", "capabilities", "currentCustodian", "vulnerabilities"],
  lore: ["coreMyth", "originSource", "symbolsSigns", "culturalImpact", "hiddenTruth"],
} as const satisfies Record<BuiltInWorldRecordKind, readonly string[]>;

export type WorldSectionKey = (typeof worldKindSectionKeys)[BuiltInWorldRecordKind][number];

export const allWorldSectionKeys = new Set<string>(Object.values(worldKindSectionKeys).flat());

export const worldRelationSchema = z.strictObject({
  recordId: z.uuid(),
  label: z.string().trim().min(1).max(80),
  notes: z.string().trim().max(400).default(""),
});

export type WorldRelationItem = z.infer<typeof worldRelationSchema>;

export const worldCustomSectionSchema = z.strictObject({
  id: z.string().trim().min(1).max(48),
  title: z.string().trim().min(1).max(80),
  value: z.string().trim().max(2400).default(""),
});

export type WorldCustomSection = z.infer<typeof worldCustomSectionSchema>;

export const worldProfileSchema = z.strictObject({
  overview: z.string().trim().max(6000).default(""),
  tags: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  sections: z.record(z.string().trim().min(1).max(48), z.string().trim().max(2400)).default({}),
  customSections: z.array(worldCustomSectionSchema).max(24).default([]),
  secrets: z.string().trim().max(2400).default(""),
  continuityNotes: z.string().trim().max(2400).default(""),
  linkedCharacterIds: z.array(z.uuid()).max(50).default([]),
  linkedLocationIds: z.array(z.uuid()).max(50).default([]),
  linkedStoryIds: z.array(z.uuid()).max(50).default([]),
  relations: z.array(worldRelationSchema).max(40).default([]),
});

export type WorldProfile = {
  overview?: string;
  tags?: string[];
  sections?: Record<string, string>;
  customSections?: WorldCustomSection[];
  secrets?: string;
  continuityNotes?: string;
  linkedCharacterIds?: string[];
  linkedLocationIds?: string[];
  linkedStoryIds?: string[];
  relations?: WorldRelationItem[];
};

export type NormalizedWorldProfile = {
  overview: string;
  tags: string[];
  sections: Record<string, string>;
  customSections: WorldCustomSection[];
  secrets: string;
  continuityNotes: string;
  linkedCharacterIds: string[];
  linkedLocationIds: string[];
  linkedStoryIds: string[];
  relations: WorldRelationItem[];
};

export const worldProfileUpdateInput = z.strictObject({
  revision: z.number().int().positive(),
  profile: worldProfileSchema,
});

export type WorldProfileUpdateInput = z.input<typeof worldProfileUpdateInput>;

function cleanUnique(values: string[] | undefined, max: number, maxLen?: number): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of values) {
    const clean = entry.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(maxLen ? clean.slice(0, maxLen) : clean);
    if (out.length >= max) break;
  }
  return out;
}

export function defaultWorldProfile(): NormalizedWorldProfile {
  return {
    overview: "",
    tags: [],
    sections: {},
    customSections: [],
    secrets: "",
    continuityNotes: "",
    linkedCharacterIds: [],
    linkedLocationIds: [],
    linkedStoryIds: [],
    relations: [],
  };
}

export function getBuiltInSectionKeysForKind(kind: string): readonly string[] {
  if (kind in worldKindSectionKeys) {
    return worldKindSectionKeys[kind as BuiltInWorldRecordKind];
  }
  return [];
}

export function normalizeWorldProfile(raw?: WorldProfile | null, kind?: WorldRecordKind): NormalizedWorldProfile {
  void kind;
  if (!raw) return defaultWorldProfile();
  const sections: Record<string, string> = {};
  if (raw.sections && typeof raw.sections === "object") {
    for (const [k, v] of Object.entries(raw.sections)) {
      const cleanKey = k.trim().slice(0, 48);
      if (!cleanKey || typeof v !== "string") continue;
      const trimmed = v.trim();
      if (trimmed) sections[cleanKey] = trimmed.slice(0, 2400);
    }
  }
  const customSections: WorldCustomSection[] = [];
  if (Array.isArray(raw.customSections)) {
    const seenIds = new Set<string>();
    for (const item of raw.customSections) {
      const id = item.id?.trim().slice(0, 48);
      const title = item.title?.trim().slice(0, 80);
      if (!id || !title || seenIds.has(id)) continue;
      seenIds.add(id);
      customSections.push({ id, title, value: item.value?.trim().slice(0, 2400) ?? "" });
      if (customSections.length >= 24) break;
    }
  }
  const relations: WorldRelationItem[] = [];
  if (Array.isArray(raw.relations)) {
    for (const item of raw.relations) {
      const label = item.label?.trim();
      if (!item.recordId || !label) continue;
      relations.push({
        recordId: item.recordId,
        label: label.slice(0, 80),
        notes: item.notes?.trim().slice(0, 400) ?? "",
      });
      if (relations.length >= 40) break;
    }
  }
  return {
    overview: raw.overview?.trim() ?? "",
    tags: cleanUnique(raw.tags, 20, 60),
    sections,
    customSections,
    secrets: raw.secrets?.trim() ?? "",
    continuityNotes: raw.continuityNotes?.trim() ?? "",
    linkedCharacterIds: cleanUnique(raw.linkedCharacterIds, 50),
    linkedLocationIds: cleanUnique(raw.linkedLocationIds, 50),
    linkedStoryIds: cleanUnique(raw.linkedStoryIds, 50),
    relations,
  };
}

export function hasWorldProfileDetails(profile: NormalizedWorldProfile): boolean {
  return Boolean(
    profile.overview || profile.secrets || profile.continuityNotes ||
    profile.tags.length || Object.keys(profile.sections).length ||
    profile.customSections.some((sec) => Boolean(sec.value)) ||
    profile.linkedCharacterIds.length || profile.linkedLocationIds.length ||
    profile.linkedStoryIds.length || profile.relations.length,
  );
}
