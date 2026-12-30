import "server-only";
import { and, eq, inArray, ne } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import { communityTemplateListings, projectTemplates } from "@/db/schema";
import type { ProjectTemplateSnapshot, TemplateOrigin } from "@/modules/universe/template-contracts";
import { verdantCopy } from "@/modules/universe/verdant-copy";

export type TemplateLibraryTemplatePreview = {
  characters: string[];
  locations: string[];
  worldRecords: Array<{ kind: string; title: string }>;
  stories: Array<{ title: string; sceneCount: number; shotCount: number }>;
  assets: Array<{ title: string; assetType: "image" | "audio" | "video"; tags: string[] }>;
};

const PREVIEW_ITEM_LIMIT = 20;

const VERDANT_CHARACTER_NAMES = new Set(
  [...verdantCopy.en.characters, ...verdantCopy.id.characters].map((c) => c.name.trim().toLowerCase()),
);
const VERDANT_LOCATION_NAMES = new Set(
  [...verdantCopy.en.locations, ...verdantCopy.id.locations].map((l) => l.name.trim().toLowerCase()),
);
const VERDANT_STORY_TITLES = new Set(
  [verdantCopy.en.story.title, verdantCopy.id.story.title].map((t) => t.trim().toLowerCase()),
);

export function isRestrictedTemplateOrigin(origin: TemplateOrigin): boolean {
  return origin !== "original";
}

function normalizeLabel(value: string): string {
  return value.trim().toLowerCase();
}

export function detectVerdantContentSignature(input: {
  characterNames: readonly string[];
  locationNames: readonly string[];
  storyTitles: readonly string[];
  assetTags: ReadonlyArray<readonly string[]>;
}): boolean {
  for (const tags of input.assetTags) {
    if (tags.some((tag) => normalizeLabel(tag) === "verdant")) {
      return true;
    }
  }

  let matchedCharacters = 0;
  for (const name of input.characterNames) {
    if (VERDANT_CHARACTER_NAMES.has(normalizeLabel(name))) {
      matchedCharacters += 1;
    }
  }
  if (matchedCharacters >= 2) {
    return true;
  }

  const matchedLocation = input.locationNames.some((name) => VERDANT_LOCATION_NAMES.has(normalizeLabel(name)));
  const matchedStory = input.storyTitles.some((title) => VERDANT_STORY_TITLES.has(normalizeLabel(title)));
  if (matchedCharacters >= 1 && (matchedLocation || matchedStory)) {
    return true;
  }

  let matchedLocationsCount = 0;
  for (const name of input.locationNames) {
    if (VERDANT_LOCATION_NAMES.has(normalizeLabel(name))) {
      matchedLocationsCount += 1;
    }
  }
  return matchedLocationsCount >= 2 && matchedStory;
}

export function detectVerdantSnapshotSignature(snapshot: ProjectTemplateSnapshot): boolean {
  return detectVerdantContentSignature({
    characterNames: snapshot.characters.map((c) => c.name),
    locationNames: snapshot.locations.map((l) => l.name),
    storyTitles: snapshot.stories.map((s) => s.title),
    assetTags: snapshot.assets.map((a) => a.tags),
  });
}

function extractValidAssetHashes(snapshot: ProjectTemplateSnapshot): Set<string> {
  const hashes = new Set<string>();
  for (const asset of snapshot.assets) {
    const hash = asset.sha256?.trim().toLowerCase();
    if (hash && /^[a-f0-9]{64}$/.test(hash)) {
      hashes.add(hash);
    }
  }
  return hashes;
}

function hasSharedAssetHash(candidateHashes: Set<string>, otherSnapshot: ProjectTemplateSnapshot): boolean {
  for (const asset of otherSnapshot.assets) {
    const hash = asset.sha256?.trim().toLowerCase();
    if (hash && candidateHashes.has(hash)) {
      return true;
    }
  }
  return false;
}

export async function detectDerivedTemplateOrigin(
  tx: Transaction,
  sellerId: string,
  template: {
    id: string;
    sourceTemplateOrigin: TemplateOrigin;
    snapshot: ProjectTemplateSnapshot;
  },
): Promise<TemplateOrigin | null> {
  if (isRestrictedTemplateOrigin(template.sourceTemplateOrigin)) {
    return template.sourceTemplateOrigin;
  }

  if (detectVerdantSnapshotSignature(template.snapshot)) {
    return "verdant";
  }

  const candidateHashes = extractValidAssetHashes(template.snapshot);
  if (candidateHashes.size === 0) {
    return null;
  }

  const globalTemplates = await tx
    .select({ snapshot: projectTemplates.snapshot })
    .from(projectTemplates)
    .where(and(eq(projectTemplates.scope, "global"), eq(projectTemplates.published, true)));
  for (const row of globalTemplates) {
    if (hasSharedAssetHash(candidateHashes, row.snapshot)) {
      return "global_template";
    }
  }

  const otherTemplateLibraryTemplates = await tx
    .select({ snapshot: projectTemplates.snapshot })
    .from(communityTemplateListings)
    .innerJoin(projectTemplates, eq(projectTemplates.id, communityTemplateListings.templateId))
    .where(
      and(
        ne(communityTemplateListings.creatorUserId, sellerId),
        ne(projectTemplates.id, template.id),
        inArray(communityTemplateListings.status, ["APPROVED", "PENDING_REVIEW"]),
      ),
    );
  for (const row of otherTemplateLibraryTemplates) {
    if (hasSharedAssetHash(candidateHashes, row.snapshot)) {
      return "community_template";
    }
  }

  return null;
}

export function extractTemplatePreview(snapshot: ProjectTemplateSnapshot): TemplateLibraryTemplatePreview {
  return {
    characters: snapshot.characters.slice(0, PREVIEW_ITEM_LIMIT).map((c) => c.name),
    locations: snapshot.locations.slice(0, PREVIEW_ITEM_LIMIT).map((l) => l.name),
    worldRecords: snapshot.worldRecords.slice(0, PREVIEW_ITEM_LIMIT).map((w) => ({
      kind: w.kind,
      title: w.versions.at(-1)?.title ?? w.kind,
    })),
    stories: snapshot.stories.slice(0, PREVIEW_ITEM_LIMIT).map((s) => ({
      title: s.title,
      sceneCount: s.scenes.length,
      shotCount: s.scenes.reduce((sum, sc) => sum + sc.shots.length, 0),
    })),
    assets: snapshot.assets.slice(0, PREVIEW_ITEM_LIMIT).map((a) => ({
      title: a.title || a.originalName,
      assetType: a.assetType,
      tags: a.tags.slice(0, 6),
    })),
  };
}
