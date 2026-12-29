import "server-only";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { cachedRead } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import {
  characterRelationships,
  characterVersions,
  characters,
  dialogueLines,
  generationJobs,
  locationConnections,
  locationVersions,
  locations,
  renderJobs,
  scenes,
  shots,
  storedImages,
  stories,
  storyTimelines,
  universeMembers,
  worldRecords,
} from "@/db/schema";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { hasPersonaDetails, normalizeCharacterPersona } from "@/modules/story/persona";
import { shotStatuses, type ShotProduction } from "@/modules/story/production";
import { compositionSchema, durationMs } from "@/modules/timeline/composition";
import { recordKinds } from "@/modules/world/contracts";
import { hasPlaceProfileDetails, normalizePlaceProfile } from "@/modules/world/place-contracts";
import { hasWorldProfileDetails, normalizeWorldProfile } from "@/modules/world/world-profile";
import { getUniverse } from "./service";

export type ShotStatusKey = (typeof shotStatuses)[number];

export type EpisodeAnalytics = {
  id: string;
  title: string;
  season: number | null;
  episode: number | null;
  scenes: number;
  shots: number;
  approvedShots: number;
  dialogues: number;
  storyboardMs: number;
  timelineClips: number;
  timelineMs: number;
};

export type ActivityItem = {
  id: string;
  kind: "render" | "generation";
  status: string;
  createdAt: string;
};

export type UniverseAnalytics = {
  plan: string;
  limits: {
    characters: number;
    locations: number;
    stories: number;
    storageBytes: number;
  };
  totals: {
    characters: number;
    charactersWithPersona: number;
    approvedCharacters: number;
    characterRelationships: number;
    places: number;
    placesWithDetails: number;
    placesOnMap: number;
    approvedPlaces: number;
    placeConnections: number;
    worldRecords: number;
    worldRecordsWithDetails: number;
    stories: number;
    scenes: number;
    shots: number;
    approvedShots: number;
    dialogues: number;
    storyboardMs: number;
    timelineMs: number;
    timelineClips: number;
    collaborators: number;
  };
  shotByStatus: Record<ShotStatusKey, number>;
  worldByKind: Record<string, number>;
  media: {
    totalCount: number;
    totalBytes: number;
    approvedCount: number;
    draftCount: number;
    byType: {
      image: { count: number; bytes: number };
      video: { count: number; bytes: number };
      audio: { count: number; bytes: number };
    };
  };
  episodes: EpisodeAnalytics[];
  jobs: {
    renders: { total: number; completed: number; active: number; failed: number };
    generations: { total: number; completed: number; active: number; failed: number };
    recent: ActivityItem[];
  };
};

export async function getUniverseAnalytics(actorId: string, universeId: string): Promise<UniverseAnalytics> {
  // Always enforce authorization BEFORE consulting cache
  const project = await getUniverse(actorId, universeId);

  return cachedRead<UniverseAnalytics>({
    namespace: "analytics",
    key: universeId,
    tags: [CacheTag.universeAnalytics(universeId), CacheTag.plans],
    ttlSeconds: 60,
    staleSeconds: 20,
    l1TtlSeconds: 5,
    loader: async () => computeUniverseAnalytics(universeId, project.ownerUserId),
  });
}

async function computeUniverseAnalytics(universeId: string, ownerUserId: string): Promise<UniverseAnalytics> {
  const db = getDatabase();

  const [
    effectivePlan,
    characterRows,
    relationshipRows,
    locationRows,
    placeConnRows,
    worldRows,
    storyRows,
    mediaRows,
    memberRows,
    renderStatusCounts,
    genStatusCounts,
    renderRows,
    genRows,
  ] = await Promise.all([
    db.transaction((tx) => readEffectivePlan(tx, ownerUserId)),
    db.select({ id: characters.id, persona: characters.persona }).from(characters)
      .where(eq(characters.universeId, universeId)),
    db.select({ id: characterRelationships.id }).from(characterRelationships)
      .where(eq(characterRelationships.universeId, universeId)),
    db.select({
      id: locations.id,
      placeProfile: locations.placeProfile,
      mapX: locations.mapX,
      mapY: locations.mapY,
    }).from(locations).where(eq(locations.universeId, universeId)),
    db.select({ id: locationConnections.id }).from(locationConnections)
      .where(eq(locationConnections.universeId, universeId)),
    db.select({
      id: worldRecords.id,
      kind: worldRecords.kind,
      profile: worldRecords.profile,
    }).from(worldRecords).where(and(eq(worldRecords.universeId, universeId), isNull(worldRecords.archivedAt))),
    db.select({
      id: stories.id,
      title: stories.title,
      season: stories.season,
      episode: stories.episode,
    }).from(stories).where(and(eq(stories.universeId, universeId), isNull(stories.deletedAt)))
      .orderBy(asc(stories.season), asc(stories.episode), asc(stories.createdAt)),
    db.select({
      assetType: storedImages.assetType,
      bytes: storedImages.bytes,
      approvedAt: storedImages.approvedAt,
    }).from(storedImages).where(and(
      eq(storedImages.universeId, universeId),
      eq(storedImages.ownerUserId, ownerUserId),
      isNotNull(storedImages.readyAt),
      isNull(storedImages.archivedAt),
    )),
    db.select({ userId: universeMembers.userId }).from(universeMembers)
      .where(eq(universeMembers.universeId, universeId)),
    db.select({ status: renderJobs.status, total: count() })
      .from(renderJobs).where(eq(renderJobs.universeId, universeId))
      .groupBy(renderJobs.status),
    db.select({ status: generationJobs.status, total: count() })
      .from(generationJobs).where(eq(generationJobs.universeId, universeId))
      .groupBy(generationJobs.status),
    db.select({ id: renderJobs.id, status: renderJobs.status, createdAt: renderJobs.createdAt })
      .from(renderJobs).where(eq(renderJobs.universeId, universeId))
      .orderBy(desc(renderJobs.createdAt)).limit(5),
    db.select({ id: generationJobs.id, status: generationJobs.status, createdAt: generationJobs.createdAt })
      .from(generationJobs).where(eq(generationJobs.universeId, universeId))
      .orderBy(desc(generationJobs.createdAt)).limit(5),
  ]);

  const charIds = characterRows.map((c) => c.id);
  const locIds = locationRows.map((l) => l.id);
  const storyIds = storyRows.map((s) => s.id);

  const [approvedCharRows, approvedLocRows, sceneRows, timelineRows, dialogueRows] = await Promise.all([
    charIds.length
      ? db.select({ characterId: characterVersions.characterId }).from(characterVersions)
          .where(and(inArray(characterVersions.characterId, charIds), isNotNull(characterVersions.approvedAt)))
      : Promise.resolve([]),
    locIds.length
      ? db.select({ locationId: locationVersions.locationId }).from(locationVersions)
          .where(and(inArray(locationVersions.locationId, locIds), isNotNull(locationVersions.approvedAt)))
      : Promise.resolve([]),
    storyIds.length
      ? db.select({ id: scenes.id, storyId: scenes.storyId }).from(scenes)
          .where(and(inArray(scenes.storyId, storyIds), isNull(scenes.deletedAt)))
      : Promise.resolve([]),
    storyIds.length
      ? db.select({ storyId: storyTimelines.storyId, composition: storyTimelines.composition })
          .from(storyTimelines).where(inArray(storyTimelines.storyId, storyIds))
      : Promise.resolve([]),
    storyIds.length
      ? db.select({ storyId: dialogueLines.storyId }).from(dialogueLines)
          .innerJoin(shots, eq(shots.id, dialogueLines.shotId))
          .innerJoin(scenes, eq(scenes.id, shots.sceneId))
          .where(and(
            inArray(dialogueLines.storyId, storyIds),
            isNull(shots.deletedAt),
            isNull(scenes.deletedAt),
          ))
      : Promise.resolve([]),
  ]);

  const sceneIds = sceneRows.map((sc) => sc.id);
  const shotRows = sceneIds.length
    ? await db.select({
        sceneId: shots.sceneId,
        durationMs: shots.durationMs,
        production: shots.production,
      }).from(shots).where(and(inArray(shots.sceneId, sceneIds), isNull(shots.deletedAt)))
    : [];

  const sceneToStory = new Map(sceneRows.map((sc) => [sc.id, sc.storyId]));
  const shotByStatus: Record<ShotStatusKey, number> = {
    approved: 0,
    review: 0,
    inProgress: 0,
    planned: 0,
    draft: 0,
  };

  const perStory = new Map<string, EpisodeAnalytics>();
  for (const st of storyRows) {
    perStory.set(st.id, {
      id: st.id,
      title: st.title,
      season: st.season,
      episode: st.episode,
      scenes: 0,
      shots: 0,
      approvedShots: 0,
      dialogues: 0,
      storyboardMs: 0,
      timelineClips: 0,
      timelineMs: 0,
    });
  }

  for (const sc of sceneRows) {
    const ep = perStory.get(sc.storyId);
    if (ep) ep.scenes += 1;
  }

  for (const line of dialogueRows) {
    const ep = perStory.get(line.storyId);
    if (ep) ep.dialogues += 1;
  }

  let totalStoryboardMs = 0;
  for (const sh of shotRows) {
    const prod = (sh.production ?? {}) as ShotProduction;
    const status: ShotStatusKey = prod.status && shotStatuses.includes(prod.status) ? prod.status : "draft";
    shotByStatus[status] += 1;
    totalStoryboardMs += sh.durationMs;

    const storyId = sceneToStory.get(sh.sceneId);
    const ep = storyId ? perStory.get(storyId) : undefined;
    if (ep) {
      ep.shots += 1;
      ep.storyboardMs += sh.durationMs;
      if (status === "approved") ep.approvedShots += 1;
    }
  }

  let totalTimelineMs = 0;
  let totalTimelineClips = 0;
  for (const row of timelineRows) {
    const parsed = compositionSchema.safeParse(row.composition);
    if (!parsed.success) continue;
    const dur = durationMs(parsed.data);
    const clipCount = parsed.data.clips.length;
    totalTimelineMs += dur;
    totalTimelineClips += clipCount;
    const ep = perStory.get(row.storyId);
    if (ep) {
      ep.timelineMs = dur;
      ep.timelineClips = clipCount;
    }
  }

  const worldByKind: Record<string, number> = Object.fromEntries(recordKinds.map((k) => [k, 0]));
  let worldRecordsWithDetails = 0;
  for (const rec of worldRows) {
    worldByKind[rec.kind] = (worldByKind[rec.kind] ?? 0) + 1;
    if (hasWorldProfileDetails(normalizeWorldProfile(rec.profile, rec.kind))) {
      worldRecordsWithDetails += 1;
    }
  }

  const media = {
    totalCount: mediaRows.length,
    totalBytes: 0,
    approvedCount: 0,
    draftCount: 0,
    byType: {
      image: { count: 0, bytes: 0 },
      video: { count: 0, bytes: 0 },
      audio: { count: 0, bytes: 0 },
    },
  };
  for (const row of mediaRows) {
    media.totalBytes += row.bytes;
    media.byType[row.assetType].count += 1;
    media.byType[row.assetType].bytes += row.bytes;
    if (row.approvedAt) media.approvedCount += 1;
    else media.draftCount += 1;
  }

  const charactersWithPersona = characterRows.filter((c) => hasPersonaDetails(normalizeCharacterPersona(c.persona))).length;
  const approvedCharacters = new Set(approvedCharRows.map((r) => r.characterId)).size;
  const placesWithDetails = locationRows.filter((l) => hasPlaceProfileDetails(normalizePlaceProfile(l.placeProfile))).length;
  const placesOnMap = locationRows.filter((l) => l.mapX !== null && l.mapY !== null).length;
  const approvedPlaces = new Set(approvedLocRows.map((r) => r.locationId)).size;

  const renderCountMap = new Map(renderStatusCounts.map((r) => [r.status, Number(r.total)]));
  const renders = {
    total: renderStatusCounts.reduce((sum, r) => sum + Number(r.total), 0),
    completed: renderCountMap.get("COMPLETED") ?? 0,
    active: (renderCountMap.get("QUEUED") ?? 0) + (renderCountMap.get("PROCESSING") ?? 0),
    failed: renderCountMap.get("FAILED") ?? 0,
  };
  const genCountMap = new Map(genStatusCounts.map((g) => [g.status, Number(g.total)]));
  const generations = {
    total: genStatusCounts.reduce((sum, g) => sum + Number(g.total), 0),
    completed: genCountMap.get("COMPLETED") ?? 0,
    active: (genCountMap.get("QUEUED") ?? 0) + (genCountMap.get("PROCESSING") ?? 0) + (genCountMap.get("SAVING") ?? 0),
    failed: (genCountMap.get("FAILED") ?? 0) + (genCountMap.get("CANCELLED") ?? 0) + (genCountMap.get("RECONCILIATION") ?? 0),
  };
  const recent: ActivityItem[] = [
    ...renderRows.map((r) => ({ id: r.id, kind: "render" as const, status: r.status, createdAt: r.createdAt.toISOString() })),
    ...genRows.map((g) => ({ id: g.id, kind: "generation" as const, status: g.status, createdAt: g.createdAt.toISOString() })),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);

  return {
    plan: effectivePlan.code,
    limits: {
      characters: effectivePlan.limits.characters,
      locations: effectivePlan.limits.locations,
      stories: effectivePlan.limits.stories,
      storageBytes: effectivePlan.limits.storageBytes,
    },
    totals: {
      characters: characterRows.length,
      charactersWithPersona,
      approvedCharacters,
      characterRelationships: relationshipRows.length,
      places: locationRows.length,
      placesWithDetails,
      placesOnMap,
      approvedPlaces,
      placeConnections: placeConnRows.length,
      worldRecords: worldRows.length,
      worldRecordsWithDetails,
      stories: storyRows.length,
      scenes: sceneRows.length,
      shots: shotRows.length,
      approvedShots: shotByStatus.approved,
      dialogues: dialogueRows.length,
      storyboardMs: totalStoryboardMs,
      timelineMs: totalTimelineMs,
      timelineClips: totalTimelineClips,
      collaborators: memberRows.length,
    },
    shotByStatus,
    worldByKind,
    media,
    episodes: Array.from(perStory.values()),
    jobs: { renders, generations, recent },
  };
}
