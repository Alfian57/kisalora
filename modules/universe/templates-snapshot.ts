import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import {
  characterReferenceSlots,
  characterRelationships,
  characterVersions,
  characters,
  dialogueLines,
  locationConnections,
  locationVersions,
  locations,
  scenes,
  shots,
  storedImages,
  stories,
  storyTimelines,
  universes,
  worldRecordVersions,
  worldRecords,
} from "@/db/schema";
import { normalizeCharacterPersona } from "@/modules/story/persona";
import { normalizePlaceProfile } from "@/modules/world/place-contracts";
import { normalizeWorldProfile } from "@/modules/world/world-profile";
import { compositionSchema, type Composition } from "@/modules/timeline/composition";
import { normalizeCreativeConfig } from "./creative-config";
import {
  emptyTemplateSnapshot,
  type AdminCreateTemplateInput,
  type ProjectTemplateSnapshot,
  type TemplateAssetSnapshot,
  type TemplateStats,
} from "./template-contracts";

export type CapturedSnapshot = {
  projectLanguage: string;
  defaultGenre: string;
  defaultDescription: string;
  snapshot: ProjectTemplateSnapshot;
  stats: TemplateStats;
  mediaToCopy: Array<{ id: string; assetType: "image" | "audio" | "video" }>;
};

export async function captureUniverseSnapshot(
  tx: Transaction,
  universeId: string,
  includeMedia: boolean,
): Promise<CapturedSnapshot | null> {
  const [project] = await tx.select().from(universes)
    .where(and(eq(universes.id, universeId), isNull(universes.deletedAt)))
    .limit(1);
  if (!project) return null;

  const rawAssets = includeMedia
    ? await tx.select().from(storedImages)
        .where(and(
          eq(storedImages.universeId, universeId),
          eq(storedImages.ownerUserId, project.ownerUserId),
          isNotNull(storedImages.readyAt),
          isNull(storedImages.archivedAt),
        ))
        .orderBy(asc(storedImages.createdAt), asc(storedImages.id))
    : [];

  const assets: TemplateAssetSnapshot[] = [];
  const validAssetIds = new Set<string>();
  for (const row of rawAssets) {
    if (!row.originalName || !row.mime || !row.sha256) continue;
    validAssetIds.add(row.id);
    assets.push({
      id: row.id,
      assetType: row.assetType,
      audioCategory: row.audioCategory ?? null,
      originalName: row.originalName,
      title: row.title,
      tags: Array.isArray(row.tags) ? row.tags : [],
      folder: row.folder,
      parentAssetId: row.parentAssetId,
      originPrompt: row.originPrompt,
      originProvider: row.originProvider,
      mime: row.mime,
      bytes: row.bytes,
      sha256: row.sha256,
      width: row.width,
      height: row.height,
      durationMs: row.durationMs,
      approved: Boolean(row.approvedAt),
    });
  }

  for (const asset of assets) {
    if (asset.parentAssetId && !validAssetIds.has(asset.parentAssetId)) {
      asset.parentAssetId = null;
    }
  }

  const keepAsset = (id?: string | null) => (id && validAssetIds.has(id) ? id : null);
  const keepAssets = (ids?: string[]) => {
    if (!ids) return undefined;
    const kept = ids.filter((id) => validAssetIds.has(id));
    return kept.length > 0 ? kept : undefined;
  };

  const characterRows = await tx.select().from(characters)
    .where(eq(characters.universeId, universeId))
    .orderBy(asc(characters.createdAt), asc(characters.id));
  const characterIds = characterRows.map((c) => c.id);
  const charVersionRows = characterIds.length
    ? await tx.select().from(characterVersions)
        .where(inArray(characterVersions.characterId, characterIds))
        .orderBy(asc(characterVersions.version))
    : [];
  const charVersionIds = charVersionRows.map((v) => v.id);
  const slotRows = charVersionIds.length && includeMedia
    ? await tx.select().from(characterReferenceSlots)
        .where(inArray(characterReferenceSlots.versionId, charVersionIds))
    : [];
  const slotsByVersion = Map.groupBy(slotRows, (row) => row.versionId);
  const versionsByChar = Map.groupBy(charVersionRows, (row) => row.characterId);

  const snapshotCharacters = characterRows.map((ch) => ({
    id: ch.id,
    name: ch.name,
    persona: normalizeCharacterPersona(ch.persona),
    graphX: ch.graphX,
    graphY: ch.graphY,
    versions: (versionsByChar.get(ch.id) ?? []).map((ver) => ({
      id: ver.id,
      version: ver.version,
      identity: ver.identity,
      profile: {
        ...ver.profile,
        videoIdAssetId: keepAsset(ver.profile.videoIdAssetId),
        referenceImageIds: keepAssets(ver.profile.referenceImageIds),
        gallery: ver.profile.gallery?.map((look) => ({
          ...look,
          imageId: keepAsset(look.imageId),
          referenceImageIds: keepAssets(look.referenceImageIds),
        })),
      },
      appearance: ver.appearance,
      imageId: keepAsset(ver.imageId),
      approved: Boolean(ver.approvedAt),
      slots: (slotsByVersion.get(ver.id) ?? [])
        .filter((s) => validAssetIds.has(s.assetId))
        .map((s) => ({ slot: s.slot, assetId: s.assetId })),
    })),
  }));

  const relationshipRows = await tx.select().from(characterRelationships)
    .where(eq(characterRelationships.universeId, universeId))
    .orderBy(asc(characterRelationships.createdAt), asc(characterRelationships.id));

  const locationRows = await tx.select().from(locations)
    .where(eq(locations.universeId, universeId))
    .orderBy(asc(locations.createdAt), asc(locations.id));
  const locationIds = locationRows.map((l) => l.id);
  const locVersionRows = locationIds.length
    ? await tx.select().from(locationVersions)
        .where(inArray(locationVersions.locationId, locationIds))
        .orderBy(asc(locationVersions.version))
    : [];
  const versionsByLoc = Map.groupBy(locVersionRows, (row) => row.locationId);

  const snapshotLocations = locationRows.map((loc) => ({
    id: loc.id,
    name: loc.name,
    placeProfile: normalizePlaceProfile(loc.placeProfile),
    mapX: loc.mapX,
    mapY: loc.mapY,
    versions: (versionsByLoc.get(loc.id) ?? []).map((ver) => ({
      id: ver.id,
      version: ver.version,
      description: ver.description,
      details: {
        ...ver.details,
        referenceImageIds: keepAssets(ver.details.referenceImageIds),
      },
      imageId: keepAsset(ver.imageId),
      approved: Boolean(ver.approvedAt),
    })),
  }));

  const locConnectionRows = await tx.select().from(locationConnections)
    .where(eq(locationConnections.universeId, universeId))
    .orderBy(asc(locationConnections.createdAt), asc(locationConnections.id));

  const worldRows = await tx.select().from(worldRecords)
    .where(and(eq(worldRecords.universeId, universeId), isNull(worldRecords.archivedAt)))
    .orderBy(asc(worldRecords.createdAt), asc(worldRecords.id));
  const worldIds = worldRows.map((w) => w.id);
  const worldVersionRows = worldIds.length
    ? await tx.select().from(worldRecordVersions)
        .where(inArray(worldRecordVersions.recordId, worldIds))
        .orderBy(asc(worldRecordVersions.version))
    : [];
  const versionsByWorld = Map.groupBy(worldVersionRows, (row) => row.recordId);

  const snapshotWorld = worldRows.map((rec) => ({
    id: rec.id,
    kind: rec.kind,
    activeVersion: rec.activeVersion,
    profile: normalizeWorldProfile(rec.profile, rec.kind),
    versions: (versionsByWorld.get(rec.id) ?? []).map((ver) => ({
      id: ver.id,
      version: ver.version,
      title: ver.title,
      description: ver.description,
      details: {
        ...ver.details,
        mechanicsVideoId: keepAsset(ver.details.mechanicsVideoId),
        referenceImageIds: keepAssets(ver.details.referenceImageIds),
      },
      referenceId: keepAsset(ver.referenceId),
      approved: Boolean(ver.approvedAt),
    })),
  }));

  const storyRows = await tx.select().from(stories)
    .where(and(eq(stories.universeId, universeId), isNull(stories.deletedAt)))
    .orderBy(asc(stories.createdAt), asc(stories.id));
  const storyIds = storyRows.map((s) => s.id);
  const sceneRows = storyIds.length
    ? await tx.select().from(scenes)
        .where(and(inArray(scenes.storyId, storyIds), isNull(scenes.deletedAt)))
        .orderBy(asc(scenes.position))
    : [];
  const sceneIds = sceneRows.map((sc) => sc.id);
  const shotRows = sceneIds.length
    ? await tx.select().from(shots)
        .where(and(inArray(shots.sceneId, sceneIds), isNull(shots.deletedAt)))
        .orderBy(asc(shots.position))
    : [];
  const shotIds = shotRows.map((sh) => sh.id);
  const dialogueRows = shotIds.length
    ? await tx.select().from(dialogueLines)
        .where(inArray(dialogueLines.shotId, shotIds))
        .orderBy(asc(dialogueLines.startMs), asc(dialogueLines.id))
    : [];
  const timelineRows = storyIds.length
    ? await tx.select().from(storyTimelines).where(inArray(storyTimelines.storyId, storyIds))
    : [];

  const scenesByStory = Map.groupBy(sceneRows, (row) => row.storyId);
  const shotsByScene = Map.groupBy(shotRows, (row) => row.sceneId);
  const dialogueByShot = Map.groupBy(dialogueRows, (row) => row.shotId);
  const timelineByStory = new Map(timelineRows.map((row) => [row.storyId, row.composition]));

  const snapshotStories = storyRows.map((st) => {
    const rawComp = timelineByStory.get(st.id);
    let timeline: Composition | null = null;
    if (rawComp) {
      const parsed = compositionSchema.safeParse(rawComp);
      if (parsed.success) {
        timeline = {
          ...parsed.data,
          clips: parsed.data.clips.filter((clip) => !clip.assetId || validAssetIds.has(clip.assetId)),
        };
      }
    }
    return {
      id: st.id,
      title: st.title,
      synopsis: st.synopsis,
      season: st.season,
      episode: st.episode,
      narrative: st.narrative,
      style: st.style,
      language: st.language,
      scenes: (scenesByStory.get(st.id) ?? []).map((sc) => ({
        id: sc.id,
        position: sc.position,
        title: sc.title,
        summary: sc.summary,
        locationVersionId: sc.locationVersionId,
        before: sc.before,
        after: sc.after,
        transition: sc.transition,
        shots: (shotsByScene.get(sc.id) ?? []).map((sh) => ({
          id: sh.id,
          position: sh.position,
          title: sh.title,
          action: sh.action,
          visualPrompt: sh.visualPrompt,
          camera: sh.camera,
          durationMs: sh.durationMs,
          characterVersionId: sh.characterVersionId,
          tailFrameAssetId: keepAsset(sh.tailFrameAssetId),
          production: (() => {
            const pic = keepAsset(sh.production.pictureId);
            const vid = keepAsset(sh.production.videoId);
            return {
              ...sh.production,
              pictureId: pic,
              videoId: vid,
              previewPictureId: keepAsset(sh.production.previewPictureId),
              previewVideoId: keepAsset(sh.production.previewVideoId),
              takeIds: keepAssets(sh.production.takeIds),
              videoReferenceIds: keepAssets(sh.production.videoReferenceIds),
              status: sh.production.status === "approved" && !pic && !vid ? "draft" : sh.production.status,
            };
          })(),
          dialogueLines: (dialogueByShot.get(sh.id) ?? []).map((line) => ({
            speaker: line.speaker,
            text: line.text,
            spokenLanguage: line.spokenLanguage,
            voiceProfileCode: line.voiceProfileCode,
            voiceProfileVersion: line.voiceProfileVersion,
            audioId: keepAsset(line.audioId),
            startMs: line.startMs,
            endMs: line.endMs,
          })),
        })),
      })),
      timeline,
    };
  });

  const snapshot: ProjectTemplateSnapshot = {
    schemaVersion: 1,
    coverAssetId: keepAsset(project.coverAssetId),
    creativeConfig: (() => {
      const normalized = normalizeCreativeConfig(project.creativeConfig);
      return { ...normalized, masterStyleAssetId: keepAsset(normalized.masterStyleAssetId) };
    })(),
    assets,
    characters: snapshotCharacters,
    characterRelationships: relationshipRows.map((rel) => ({
      sourceCharacterId: rel.sourceCharacterId,
      targetCharacterId: rel.targetCharacterId,
      label: rel.label,
      reverseLabel: rel.reverseLabel,
      category: rel.category,
      direction: rel.direction,
      status: rel.status,
      strength: rel.strength,
      description: rel.description,
      storyLinks: Array.isArray(rel.storyLinks) ? rel.storyLinks : [],
    })),
    locations: snapshotLocations,
    locationConnections: locConnectionRows.map((conn) => ({
      sourceLocationId: conn.sourceLocationId,
      targetLocationId: conn.targetLocationId,
      label: conn.label,
      reverseLabel: conn.reverseLabel,
      category: conn.category,
      direction: conn.direction,
      status: conn.status,
      travelTime: conn.travelTime,
      description: conn.description,
      storyLinks: Array.isArray(conn.storyLinks) ? conn.storyLinks : [],
    })),
    worldRecords: snapshotWorld,
    stories: snapshotStories,
  };

  const stats: TemplateStats = {
    characters: snapshotCharacters.length,
    relationships: relationshipRows.length,
    locations: snapshotLocations.length,
    worldRecords: snapshotWorld.length,
    stories: snapshotStories.length,
    assets: assets.length,
    totalBytes: assets.reduce((sum, item) => sum + item.bytes, 0),
  };

  return {
    projectLanguage: project.projectLanguage,
    defaultGenre: project.genre,
    defaultDescription: project.description,
    snapshot,
    stats,
    mediaToCopy: assets.map((a) => ({ id: a.id, assetType: a.assetType })),
  };
}

export function buildCustomStarterSnapshot(
  input: Extract<AdminCreateTemplateInput, { source: "custom" }>,
): { snapshot: ProjectTemplateSnapshot; stats: TemplateStats } {
  const snapshot = emptyTemplateSnapshot();

  snapshot.characters = input.characters.map((ch) => ({
    id: randomUUID(),
    name: ch.name,
    persona: normalizeCharacterPersona({ archetype: ch.archetype }),
    graphX: null,
    graphY: null,
    versions: [{
      id: randomUUID(),
      version: 1,
      identity: ch.identity,
      profile: ch.role ? { role: ch.role } : {},
      appearance: "",
      imageId: null,
      approved: false,
      slots: [],
    }],
  }));

  snapshot.locations = input.locations.map((loc) => ({
    id: randomUUID(),
    name: loc.name,
    versions: [{
      id: randomUUID(),
      version: 1,
      description: loc.description,
      details: {},
      imageId: null,
      approved: false,
    }],
  }));

  snapshot.stories = input.stories.map((st) => ({
    id: randomUUID(),
    title: st.title,
    synopsis: st.synopsis,
    season: null,
    episode: null,
    narrative: "",
    style: "",
    language: input.projectLanguage,
    scenes: [],
    timeline: null,
  }));

  const stats: TemplateStats = {
    characters: snapshot.characters.length,
    relationships: 0,
    locations: snapshot.locations.length,
    worldRecords: 0,
    stories: snapshot.stories.length,
    assets: 0,
    totalBytes: 0,
  };

  return { snapshot, stats };
}
