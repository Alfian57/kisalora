import { z } from "zod";
import type { recordKinds } from "./contracts";

export type WorldRecordKind = (typeof recordKinds)[number];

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
} as const satisfies Record<WorldRecordKind, readonly string[]>;

export type WorldSectionKey = (typeof worldKindSectionKeys)[WorldRecordKind][number];

export const allWorldSectionKeys = new Set<string>(Object.values(worldKindSectionKeys).flat());

export const worldRelationSchema = z.strictObject({
  recordId: z.uuid(),
  label: z.string().trim().min(1).max(80),
  notes: z.string().trim().max(400).default(""),
});

export type WorldRelationItem = z.infer<typeof worldRelationSchema>;

export const worldProfileSchema = z.strictObject({
  overview: z.string().trim().max(6000).default(""),
  tags: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  sections: z.record(z.string().min(1).max(40), z.string().trim().max(2400))
    .refine((obj) => Object.keys(obj).every((k) => allWorldSectionKeys.has(k)), {
      message: "Unsupported world detail key",
    })
    .default({}),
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

export type WorldProfileUpdateInput = z.infer<typeof worldProfileUpdateInput>;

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
    secrets: "",
    continuityNotes: "",
    linkedCharacterIds: [],
    linkedLocationIds: [],
    linkedStoryIds: [],
    relations: [],
  };
}

export function normalizeWorldProfile(raw?: WorldProfile | null, kind?: WorldRecordKind): NormalizedWorldProfile {
  if (!raw) return defaultWorldProfile();
  const allowedKeys = kind ? new Set(worldKindSectionKeys[kind]) : allWorldSectionKeys;
  const sections: Record<string, string> = {};
  if (raw.sections && typeof raw.sections === "object") {
    for (const [k, v] of Object.entries(raw.sections)) {
      if (!allowedKeys.has(k) || typeof v !== "string") continue;
      const trimmed = v.trim();
      if (trimmed) sections[k] = trimmed.slice(0, 2400);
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
    profile.linkedCharacterIds.length || profile.linkedLocationIds.length ||
    profile.linkedStoryIds.length || profile.relations.length,
  );
}
