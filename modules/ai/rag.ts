import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { normalizeCreativeConfig } from "@/modules/universe/creative-config";
import type { Database, Transaction } from "@/db/connect";
import {
  characterReferenceSlots,
  characterRelationships,
  characters,
  characterVersions,
  locationConnections,
  locations,
  locationVersions,
  scenes,
  shots,
  stories,
  universes,
  worldRecords,
  worldRecordVersions,
  type ContextSourceRef,
} from "@/db/schema";

type DbLike = Database | Transaction;

export type RetrievedCharacter = {
  id: string;
  versionId: string;
  name: string;
  identity: string;
  appearance: string;
  profile: Record<string, unknown>;
  persona: Record<string, unknown>;
  imageId: string | null;
  slots: Array<{ slot: string; assetId: string; notes: string }>;
  relationships: string[];
};

export type RetrievedLocation = {
  id: string;
  versionId: string;
  name: string;
  description: string;
  details: Record<string, unknown>;
  placeProfile: Record<string, unknown>;
  imageId: string | null;
  connections: string[];
};

export type RetrievedWorldEntry = {
  id: string;
  kind: string;
  title: string;
  description: string;
  details: Record<string, unknown>;
  profile: Record<string, unknown>;
};

export type UniverseRagContext = {
  universeName: string;
  universeGenre: string;
  projectLanguage: string;
  visualStyleDirective?: string;
  style?: RetrievedWorldEntry;
  characters: RetrievedCharacter[];
  locations: RetrievedLocation[];
  props: RetrievedWorldEntry[];
  worldLore: RetrievedWorldEntry[];
  storySummary?: {
    title: string;
    synopsis: string;
    style: string;
    language: string;
  };
  previousBeats: string[];
  recommendedReferenceAssetIds: string[];
  sources: ContextSourceRef[];
};

export type RetrieveContextInput = {
  universeId: string;
  userPrompt?: string;
  storyId?: string | null;
  sceneId?: string | null;
  shotId?: string | null;
  characterVersionId?: string | null;
  characterVersionIds?: string[];
  locationVersionId?: string | null;
  worldRecordId?: string | null;
  maxLoreEntries?: number;
};

function tokenize(text: string): string[] {
  return [...new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, " ")
      .split(/\s+/)
      .filter((token) => token.length >= 3),
  )].slice(0, 40);
}

function lexicalScore(queryTokens: string[], haystack: string): number {
  if (!queryTokens.length || !haystack) return 0;
  const lower = haystack.toLowerCase();
  let score = 0;
  for (const token of queryTokens) {
    if (lower.includes(token)) score += token.length >= 6 ? 2 : 1;
  }
  return score;
}

export async function retrieveUniverseContext(
  db: DbLike,
  input: RetrieveContextInput,
): Promise<UniverseRagContext> {
  const [universe] = await db
    .select({
      id: universes.id,
      name: universes.name,
      genre: universes.genre,
      projectLanguage: universes.projectLanguage,
      creativeConfig: universes.creativeConfig,
    })
    .from(universes)
    .where(and(eq(universes.id, input.universeId), isNull(universes.deletedAt)));

  if (!universe) {
    return {
      universeName: "",
      universeGenre: "",
      projectLanguage: "en",
      characters: [],
      locations: [],
      props: [],
      worldLore: [],
      previousBeats: [],
      recommendedReferenceAssetIds: [],
      sources: [],
    };
  }

  const queryTokens = tokenize(input.userPrompt ?? "");
  const sources: ContextSourceRef[] = [];
  const recommendedRefIds: string[] = [];
  const pushRef = (assetId: string | null | undefined) => {
    if (assetId && !recommendedRefIds.includes(assetId) && recommendedRefIds.length < 6) {
      recommendedRefIds.push(assetId);
    }
  };

  // Fetch universe world records & versions (strictly scoped to universeId)
  const recordRows = await db
    .select({ record: worldRecords, version: worldRecordVersions })
    .from(worldRecords)
    .innerJoin(worldRecordVersions, eq(worldRecordVersions.recordId, worldRecords.id))
    .where(and(eq(worldRecords.universeId, input.universeId), isNull(worldRecords.archivedAt)))
    .orderBy(desc(worldRecordVersions.version));

  const latestByRecord = new Map<string, { record: typeof worldRecords.$inferSelect; version: typeof worldRecordVersions.$inferSelect }>();
  for (const row of recordRows) {
    const existing = latestByRecord.get(row.record.id);
    if (!existing) {
      latestByRecord.set(row.record.id, row);
    } else if (row.record.activeVersion !== null && row.version.version === row.record.activeVersion) {
      latestByRecord.set(row.record.id, row);
    }
  }

  let style: RetrievedWorldEntry | undefined;
  const props: RetrievedWorldEntry[] = [];
  const loreCandidates: Array<{ entry: RetrievedWorldEntry; score: number }> = [];

  for (const { record, version } of latestByRecord.values()) {
    const entry: RetrievedWorldEntry = {
      id: record.id,
      kind: record.kind,
      title: version.title,
      description: version.description,
      details: version.details as Record<string, unknown>,
      profile: record.profile as Record<string, unknown>,
    };
    if (record.kind === "style" && (!style || version.approvedAt)) {
      style = entry;
      continue;
    }
    const isRequested = input.worldRecordId === record.id;
    const score =
      (isRequested ? 100 : 0) +
      lexicalScore(queryTokens, `${version.title} ${version.description} ${JSON.stringify(record.profile)}`);
    if (record.kind === "prop" && (isRequested || score > 0)) {
      props.push(entry);
    } else if (isRequested || score > 0 || queryTokens.length === 0) {
      loreCandidates.push({ entry, score: isRequested ? 100 : score });
    }
  }

  if (style) {
    sources.push({ kind: "style", id: style.id, title: style.title, reason: "Active visual style" });
  }

  const maxLore = input.maxLoreEntries ?? 4;
  const worldLore = loreCandidates
    .sort((a, b) => b.score - a.score)
    .slice(0, maxLore)
    .map(({ entry }) => entry);

  for (const item of worldLore) {
    sources.push({
      kind: "world",
      id: item.id,
      title: item.title,
      reason: input.worldRecordId === item.id ? "Selected world record" : `Relevant ${item.kind}`,
    });
  }
  for (const prop of props.slice(0, 3)) {
    sources.push({ kind: "prop", id: prop.id, title: prop.title, reason: "Referenced prop" });
  }

  // Fetch characters + latest/requested versions + slots + relationships
  const charRows = await db
    .select({ character: characters, version: characterVersions })
    .from(characters)
    .innerJoin(characterVersions, eq(characterVersions.characterId, characters.id))
    .where(eq(characters.universeId, input.universeId))
    .orderBy(desc(characterVersions.approvedAt), desc(characterVersions.version));

  const targetCharVersionIds = new Set<string>([
    ...(input.characterVersionId ? [input.characterVersionId] : []),
    ...(input.characterVersionIds ?? []),
  ]);

  const charById = new Map<string, { character: typeof characters.$inferSelect; version: typeof characterVersions.$inferSelect }>();
  for (const row of charRows) {
    const picked = charById.get(row.character.id);
    const rowRequested = targetCharVersionIds.has(row.version.id);
    const pickedRequested = picked ? targetCharVersionIds.has(picked.version.id) : false;
    const rowActive = row.character.activeVersionId === row.version.id;
    const pickedActive = picked ? picked.character.activeVersionId === picked.version.id : false;

    if (!picked || (rowRequested && !pickedRequested) || (!pickedRequested && rowActive && !pickedActive)) {
      charById.set(row.character.id, row);
    }
  }

  const allSlots = charRows.length
    ? await db
        .select()
        .from(characterReferenceSlots)
        .where(inArray(characterReferenceSlots.versionId, [...charById.values()].map((r) => r.version.id)))
    : [];
  const slotsByVersion = new Map<string, typeof allSlots>();
  for (const s of allSlots) {
    const arr = slotsByVersion.get(s.versionId) ?? [];
    arr.push(s);
    slotsByVersion.set(s.versionId, arr);
  }

  const relRows = await db
    .select()
    .from(characterRelationships)
    .where(eq(characterRelationships.universeId, input.universeId));
  const charNameById = new Map<string, string>();
  for (const { character } of charById.values()) charNameById.set(character.id, character.name);

  const selectedCharacters: RetrievedCharacter[] = [];
  for (const { character, version } of charById.values()) {
    const explicit = targetCharVersionIds.has(version.id);
    const mentioned = queryTokens.length > 0 && lexicalScore(queryTokens, character.name) > 0;
    if (!explicit && !mentioned && (targetCharVersionIds.size > 0 || queryTokens.length > 0)) continue;
    const rels = relRows
      .filter((r) => r.sourceCharacterId === character.id || r.targetCharacterId === character.id)
      .slice(0, 6)
      .map((r) => {
        const otherId = r.sourceCharacterId === character.id ? r.targetCharacterId : r.sourceCharacterId;
        const otherName = charNameById.get(otherId) ?? "Unknown";
        const label = r.sourceCharacterId === character.id ? r.label : r.reverseLabel || r.label;
        return `${character.name} -> ${otherName}: ${label} (${r.category})`;
      });
    const slots = (slotsByVersion.get(version.id) ?? []).map((s) => ({
      slot: s.slot,
      assetId: s.assetId,
      notes: s.notes,
    }));
    const frontSlot = slots.find((s) => s.slot === "front");
    pushRef(frontSlot?.assetId ?? version.imageId);
    for (const s of slots) {
      if (["back", "sideLeft", "sideRight", "bodyDetail", "outfitDetail", "faceDetail"].includes(s.slot)) {
        pushRef(s.assetId);
      }
    }
    selectedCharacters.push({
      id: character.id,
      versionId: version.id,
      name: character.name,
      identity: version.identity,
      appearance: version.appearance,
      profile: version.profile as Record<string, unknown>,
      persona: character.persona as Record<string, unknown>,
      imageId: version.imageId,
      slots,
      relationships: rels,
    });
    sources.push({
      kind: "character",
      id: character.id,
      title: character.name,
      reason: explicit ? `Selected (${slots.length} angle refs)` : "Mentioned in prompt",
    });
  }

  // Fetch locations + connections
  const locRows = await db
    .select({ location: locations, version: locationVersions })
    .from(locations)
    .innerJoin(locationVersions, eq(locationVersions.locationId, locations.id))
    .where(eq(locations.universeId, input.universeId))
    .orderBy(desc(locationVersions.approvedAt), desc(locationVersions.version));

  const locById = new Map<string, { location: typeof locations.$inferSelect; version: typeof locationVersions.$inferSelect }>();
  for (const row of locRows) {
    const picked = locById.get(row.location.id);
    if (!picked || input.locationVersionId === row.version.id) {
      if (!picked || picked.version.id !== input.locationVersionId) {
        locById.set(row.location.id, row);
      }
    }
  }
  const connRows = await db
    .select()
    .from(locationConnections)
    .where(eq(locationConnections.universeId, input.universeId));
  const locNameById = new Map<string, string>();
  for (const { location } of locById.values()) locNameById.set(location.id, location.name);

  const selectedLocations: RetrievedLocation[] = [];
  for (const { location, version } of locById.values()) {
    const explicit = input.locationVersionId === version.id;
    const mentioned = queryTokens.length > 0 && lexicalScore(queryTokens, location.name) > 0;
    if (!explicit && !mentioned) continue;
    const conns = connRows
      .filter((c) => c.sourceLocationId === location.id || c.targetLocationId === location.id)
      .slice(0, 5)
      .map((c) => {
        const otherId = c.sourceLocationId === location.id ? c.targetLocationId : c.sourceLocationId;
        return `${location.name} -> ${locNameById.get(otherId) ?? "Unknown"}: ${c.label}`;
      });
    pushRef(version.imageId);
    selectedLocations.push({
      id: location.id,
      versionId: version.id,
      name: location.name,
      description: version.description,
      details: version.details as Record<string, unknown>,
      placeProfile: location.placeProfile as Record<string, unknown>,
      imageId: version.imageId,
      connections: conns,
    });
    sources.push({
      kind: "location",
      id: location.id,
      title: location.name,
      reason: explicit ? "Selected location" : "Mentioned in prompt",
    });
  }

  // Story & previous beats context
  let storySummary: UniverseRagContext["storySummary"];
  const previousBeats: string[] = [];
  if (input.storyId) {
    const [story] = await db
      .select()
      .from(stories)
      .where(and(eq(stories.id, input.storyId), eq(stories.universeId, input.universeId), isNull(stories.deletedAt)));
    if (story) {
      storySummary = {
        title: story.title,
        synopsis: story.synopsis.slice(0, 600),
        style: story.style,
        language: story.language,
      };
      sources.push({ kind: "story", id: story.id, title: story.title, reason: "Active story" });
      const storyScenes = await db
        .select()
        .from(scenes)
        .where(and(eq(scenes.storyId, story.id), isNull(scenes.deletedAt)))
        .orderBy(asc(scenes.position))
        .limit(8);
      for (const sc of storyScenes.slice(-3)) {
        previousBeats.push(`Scene ${sc.position} (${sc.title}): ${sc.summary}`.slice(0, 240));
      }
      if (storyScenes.length > 0) {
        const lastScene = storyScenes[storyScenes.length - 1];
        const recentShots = await db
          .select({ position: shots.position, title: shots.title, action: shots.action })
          .from(shots)
          .where(and(eq(shots.sceneId, lastScene.id), isNull(shots.deletedAt), isNotNull(shots.title)))
          .orderBy(asc(shots.position))
          .limit(5);
        for (const sh of recentShots.slice(-3)) {
          previousBeats.push(`Shot ${sh.position} (${sh.title}): ${sh.action}`.slice(0, 220));
        }
      }
    }
  }

  const normalizedConfig = normalizeCreativeConfig(universe.creativeConfig);

  return {
    universeName: universe.name,
    universeGenre: universe.genre,
    projectLanguage: universe.projectLanguage,
    visualStyleDirective: normalizedConfig.visualStyleDirective || undefined,
    style,
    characters: selectedCharacters.slice(0, 4),
    locations: selectedLocations.slice(0, 2),
    props: props.slice(0, 3),
    worldLore,
    storySummary,
    previousBeats,
    recommendedReferenceAssetIds: recommendedRefIds,
    sources,
  };
}
