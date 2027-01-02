import "server-only";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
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
  worldRecordVersions,
  worldRecords,
} from "@/db/schema";
import { reserveImageBytes } from "@/modules/asset/capacity";
import { copyTemplateAssetToUniverse } from "@/modules/asset/storage";
import type { PlanLimits } from "@/modules/plans/catalog";
import { enforceCount } from "@/modules/plans/entitlements";
import { normalizeCharacterPersona } from "@/modules/story/persona";
import { normalizePlaceProfile } from "@/modules/world/place-contracts";
import { normalizeWorldProfile } from "@/modules/world/world-profile";
import type { ProjectTemplateSnapshot } from "./template-contracts";

function remapOpt(map: Map<string, string>, id?: string | null): string | null {
  if (!id) return null;
  return map.get(id) ?? null;
}

function remapIds(map: Map<string, string>, ids?: string[]): string[] | undefined {
  if (!ids) return undefined;
  const remapped = ids.flatMap((id) => {
    const mapped = map.get(id);
    return mapped ? [mapped] : [];
  });
  return remapped.length > 0 ? remapped : undefined;
}

export async function instantiateTemplate(
  tx: Transaction,
  ownerId: string,
  universeId: string,
  templateId: string,
  snapshot: ProjectTemplateSnapshot,
  limits: PlanLimits,
  written: string[],
): Promise<{ coverAssetId: string | null; masterStyleAssetId: string | null }> {
  // 1. Validate plan count limits upfront
  if (snapshot.characters.length > 0) enforceCount(snapshot.characters.length - 1, limits.characters);
  if (snapshot.locations.length > 0) enforceCount(snapshot.locations.length - 1, limits.locations);
  if (snapshot.stories.length > 0) enforceCount(snapshot.stories.length - 1, limits.stories);

  for (const ch of snapshot.characters) {
    if (ch.versions.length > 0) enforceCount(ch.versions.length - 1, limits.versions);
  }
  for (const loc of snapshot.locations) {
    if (loc.versions.length > 0) enforceCount(loc.versions.length - 1, limits.versions);
  }
  for (const rec of snapshot.worldRecords) {
    if (rec.versions.length > 0) enforceCount(rec.versions.length - 1, limits.versions);
  }
  for (const st of snapshot.stories) {
    if (st.scenes.length > 0) enforceCount(st.scenes.length - 1, limits.scenes);
    for (const sc of st.scenes) {
      if (sc.shots.length > 0) enforceCount(sc.shots.length - 1, limits.shots);
    }
  }

  // 2. Copy template media assets with storage quota reservation.
  // Mark each copied file ready immediately so concurrent upload slot caps
  // (`readyAt IS NULL`) never block cloning multi-asset templates.
  const assetMap = new Map<string, string>();
  const now = new Date();
  for (const asset of snapshot.assets) {
    const newId = await reserveImageBytes(
      tx,
      ownerId,
      universeId,
      asset.bytes,
      limits,
      undefined,
      asset.assetType,
      "upload",
    );
    const copiedPath = await copyTemplateAssetToUniverse(
      templateId,
      ownerId,
      universeId,
      asset.assetType,
      asset.id,
      newId,
    );
    written.push(copiedPath);
    assetMap.set(asset.id, newId);

    await tx.update(storedImages).set({
      originalName: asset.originalName,
      title: asset.title,
      tags: asset.tags,
      folder: asset.folder,
      parentAssetId: null,
      originPrompt: asset.originPrompt,
      originProvider: asset.originProvider,
      mime: asset.mime,
      bytes: asset.bytes,
      sha256: asset.sha256,
      width: asset.width,
      height: asset.height,
      durationMs: asset.durationMs,
      audioCategory: asset.audioCategory ?? null,
      readyAt: now,
      approvedAt: asset.approved ? now : null,
    }).where(eq(storedImages.id, newId));
  }

  for (const asset of snapshot.assets) {
    if (!asset.parentAssetId) continue;
    const newId = assetMap.get(asset.id);
    const parentId = remapOpt(assetMap, asset.parentAssetId);
    if (!newId || !parentId) continue;
    await tx.update(storedImages).set({ parentAssetId: parentId }).where(eq(storedImages.id, newId));
  }

  // 3. Pre-generate UUID maps for all entities so cross-references resolve cleanly
  const charMap = new Map(snapshot.characters.map((c) => [c.id, randomUUID()]));
  const charVerMap = new Map(snapshot.characters.flatMap((c) => c.versions.map((v) => [v.id, randomUUID()])));
  const locMap = new Map(snapshot.locations.map((l) => [l.id, randomUUID()]));
  const locVerMap = new Map(snapshot.locations.flatMap((l) => l.versions.map((v) => [v.id, randomUUID()])));
  const worldMap = new Map(snapshot.worldRecords.map((w) => [w.id, randomUUID()]));
  const worldVerMap = new Map(snapshot.worldRecords.flatMap((w) => w.versions.map((v) => [v.id, randomUUID()])));
  const storyMap = new Map(snapshot.stories.map((s) => [s.id, randomUUID()]));
  const sceneMap = new Map(snapshot.stories.flatMap((s) => s.scenes.map((sc) => [sc.id, randomUUID()])));
  const shotMap = new Map(snapshot.stories.flatMap((s) => s.scenes.flatMap((sc) => sc.shots.map((sh) => [sh.id, randomUUID()]))));

  // 4. Insert characters, personas, visual versions, and reference slots
  for (const ch of snapshot.characters) {
    const newCharId = charMap.get(ch.id)!;
    const normalizedPersona = normalizeCharacterPersona(ch.persona);
    const remappedPersona = {
      ...normalizedPersona,
      arcs: normalizedPersona.arcs.flatMap((arc) => {
        const mappedStoryId = storyMap.get(arc.storyId);
        return mappedStoryId ? [{ ...arc, storyId: mappedStoryId }] : [];
      }),
    };
    await tx.insert(characters).values({
      id: newCharId,
      universeId,
      name: ch.name,
      persona: remappedPersona,
      graphX: ch.graphX,
      graphY: ch.graphY,
    });

    for (const ver of ch.versions) {
      const newVerId = charVerMap.get(ver.id)!;
      const remappedProfile = {
        ...ver.profile,
        videoIdAssetId: remapOpt(assetMap, ver.profile.videoIdAssetId),
        referenceImageIds: remapIds(assetMap, ver.profile.referenceImageIds),
        gallery: ver.profile.gallery?.map((look) => ({
          ...look,
          imageId: remapOpt(assetMap, look.imageId),
          referenceImageIds: remapIds(assetMap, look.referenceImageIds),
        })),
        states: ver.profile.states?.flatMap((state) => {
          const mappedStoryId = storyMap.get(state.storyId);
          return mappedStoryId ? [{ ...state, storyId: mappedStoryId }] : [];
        }),
      };
      await tx.insert(characterVersions).values({
        id: newVerId,
        characterId: newCharId,
        version: ver.version,
        identity: ver.identity,
        profile: remappedProfile,
        appearance: ver.appearance,
        imageId: remapOpt(assetMap, ver.imageId),
        approvedAt: ver.approved ? now : null,
      });

      const slotRows = ver.slots.flatMap((slot) => {
        const mappedAsset = assetMap.get(slot.assetId);
        return mappedAsset ? [{ versionId: newVerId, slot: slot.slot, assetId: mappedAsset }] : [];
      });
      if (slotRows.length) {
        await tx.insert(characterReferenceSlots).values(slotRows);
      }
    }
  }

  // 5. Insert character relationships
  for (const rel of snapshot.characterRelationships) {
    const src = charMap.get(rel.sourceCharacterId);
    const dst = charMap.get(rel.targetCharacterId);
    if (!src || !dst || src === dst) continue;
    const remappedLinks = rel.storyLinks.flatMap((link) => {
      const mappedStoryId = storyMap.get(link.storyId);
      return mappedStoryId ? [{ storyId: mappedStoryId, moment: link.moment }] : [];
    });
    await tx.insert(characterRelationships).values({
      universeId,
      sourceCharacterId: src,
      targetCharacterId: dst,
      label: rel.label,
      reverseLabel: rel.reverseLabel,
      category: rel.category,
      direction: rel.direction,
      status: rel.status,
      strength: rel.strength,
      description: rel.description,
      storyLinks: remappedLinks,
    });
  }

  // 6. Insert locations, profiles, map coordinates & versions
  for (const loc of snapshot.locations) {
    const newLocId = locMap.get(loc.id)!;
    const normalizedPlace = normalizePlaceProfile(loc.placeProfile);
    const remappedPlace = {
      ...normalizedPlace,
      linkedCharacterIds: normalizedPlace.linkedCharacterIds.flatMap((id) => {
        const mapped = charMap.get(id);
        return mapped ? [mapped] : [];
      }),
      linkedStoryIds: normalizedPlace.linkedStoryIds.flatMap((id) => {
        const mapped = storyMap.get(id);
        return mapped ? [mapped] : [];
      }),
    };
    await tx.insert(locations).values({
      id: newLocId,
      universeId,
      name: loc.name,
      placeProfile: remappedPlace,
      mapX: loc.mapX ?? null,
      mapY: loc.mapY ?? null,
    });
    for (const ver of loc.versions) {
      const newVerId = locVerMap.get(ver.id)!;
      await tx.insert(locationVersions).values({
        id: newVerId,
        locationId: newLocId,
        version: ver.version,
        description: ver.description,
        details: {
          ...ver.details,
          parentLocationId: remapOpt(locMap, ver.details.parentLocationId),
          regionId: remapOpt(worldMap, ver.details.regionId),
          referenceImageIds: remapIds(assetMap, ver.details.referenceImageIds),
        },
        imageId: remapOpt(assetMap, ver.imageId),
        approvedAt: ver.approved ? now : null,
      });
    }
  }

  for (const conn of snapshot.locationConnections ?? []) {
    const src = locMap.get(conn.sourceLocationId);
    const dst = locMap.get(conn.targetLocationId);
    if (!src || !dst || src === dst) continue;
    const remappedLinks = conn.storyLinks.flatMap((link) => {
      const mappedStoryId = storyMap.get(link.storyId);
      return mappedStoryId ? [{ storyId: mappedStoryId, moment: link.moment }] : [];
    });
    await tx.insert(locationConnections).values({
      universeId,
      sourceLocationId: src,
      targetLocationId: dst,
      label: conn.label,
      reverseLabel: conn.reverseLabel,
      category: conn.category,
      direction: conn.direction,
      status: conn.status,
      travelTime: conn.travelTime,
      description: conn.description,
      storyLinks: remappedLinks,
    });
  }

  // 7. Insert world records, rich profiles & versions
  for (const rec of snapshot.worldRecords) {
    const newRecId = worldMap.get(rec.id)!;
    const normalizedWorld = normalizeWorldProfile(rec.profile, rec.kind);
    const remappedWorld = {
      ...normalizedWorld,
      linkedCharacterIds: normalizedWorld.linkedCharacterIds.flatMap((id) => {
        const mapped = charMap.get(id);
        return mapped ? [mapped] : [];
      }),
      linkedLocationIds: normalizedWorld.linkedLocationIds.flatMap((id) => {
        const mapped = locMap.get(id);
        return mapped ? [mapped] : [];
      }),
      linkedStoryIds: normalizedWorld.linkedStoryIds.flatMap((id) => {
        const mapped = storyMap.get(id);
        return mapped ? [mapped] : [];
      }),
      relations: normalizedWorld.relations.flatMap((rel) => {
        const mapped = worldMap.get(rel.recordId);
        return mapped && mapped !== newRecId ? [{ ...rel, recordId: mapped }] : [];
      }),
    };
    await tx.insert(worldRecords).values({
      id: newRecId,
      universeId,
      kind: rec.kind,
      activeVersion: rec.activeVersion,
      profile: remappedWorld,
    });
    for (const ver of rec.versions) {
      const newVerId = worldVerMap.get(ver.id)!;
      await tx.insert(worldRecordVersions).values({
        id: newVerId,
        recordId: newRecId,
        version: ver.version,
        title: ver.title,
        description: ver.description,
        details: {
          ...ver.details,
          ownerId: remapOpt(charMap, ver.details.ownerId),
          locationId: remapOpt(locMap, ver.details.locationId),
          relatedRecordId: remapOpt(worldMap, ver.details.relatedRecordId),
          storyId: remapOpt(storyMap, ver.details.storyId),
          mechanicsVideoId: remapOpt(assetMap, ver.details.mechanicsVideoId),
          referenceImageIds: remapIds(assetMap, ver.details.referenceImageIds),
          history: ver.details.history?.flatMap((entry) => {
            const mappedStoryId = storyMap.get(entry.storyId);
            return mappedStoryId
              ? [{
                  ...entry,
                  storyId: mappedStoryId,
                  ownerId: remapOpt(charMap, entry.ownerId),
                  locationId: remapOpt(locMap, entry.locationId),
                }]
              : [];
          }),
        },
        referenceId: remapOpt(assetMap, ver.referenceId),
        approvedAt: ver.approved ? now : null,
      });
    }
  }

  // 8. Insert stories, scenes, shots, dialogue lines, and timelines
  for (const st of snapshot.stories) {
    const newStoryId = storyMap.get(st.id)!;
    await tx.insert(stories).values({
      id: newStoryId,
      universeId,
      title: st.title,
      synopsis: st.synopsis,
      season: st.season,
      episode: st.episode,
      narrative: st.narrative,
      style: st.style,
      language: st.language,
    });

    for (const sc of st.scenes) {
      const newSceneId = sceneMap.get(sc.id)!;
      await tx.insert(scenes).values({
        id: newSceneId,
        storyId: newStoryId,
        position: sc.position,
        title: sc.title,
        summary: sc.summary,
        locationVersionId: remapOpt(locVerMap, sc.locationVersionId),
        before: sc.before,
        after: sc.after,
        transition: sc.transition,
      });

      for (const sh of sc.shots) {
        const newShotId = shotMap.get(sh.id)!;
        await tx.insert(shots).values({
          id: newShotId,
          sceneId: newSceneId,
          position: sh.position,
          title: sh.title,
          action: sh.action,
          visualPrompt: sh.visualPrompt ?? "",
          camera: sh.camera,
          durationMs: sh.durationMs,
          characterVersionId: remapOpt(charVerMap, sh.characterVersionId),
          tailFrameAssetId: remapOpt(assetMap, sh.tailFrameAssetId),
          production: (() => {
            const pic = remapOpt(assetMap, sh.production.pictureId);
            const vid = remapOpt(assetMap, sh.production.videoId);
            return {
              ...sh.production,
              castVersionIds: sh.production.castVersionIds?.flatMap((id) => {
                const mapped = charVerMap.get(id);
                return mapped ? [mapped] : [];
              }),
              props: sh.production.props?.flatMap((prop) => {
                const mappedVer = worldVerMap.get(prop.versionId);
                return mappedVer ? [{ ...prop, versionId: mappedVer, ownerId: remapOpt(charMap, prop.ownerId) }] : [];
              }),
              pictureId: pic,
              videoId: vid,
              previewPictureId: remapOpt(assetMap, sh.production.previewPictureId),
              previewVideoId: remapOpt(assetMap, sh.production.previewVideoId),
              takeIds: sh.production.takeIds?.flatMap((id) => {
                const mapped = assetMap.get(id);
                return mapped ? [mapped] : [];
              }),
              videoReferenceIds: remapIds(assetMap, sh.production.videoReferenceIds),
              status: sh.production.status === "approved" && !pic && !vid ? "draft" : sh.production.status,
            };
          })(),
        });

        for (const line of sh.dialogueLines) {
          await tx.insert(dialogueLines).values({
            storyId: newStoryId,
            shotId: newShotId,
            speaker: line.speaker,
            text: line.text,
            spokenLanguage: line.spokenLanguage,
            voiceProfileCode: line.voiceProfileCode,
            voiceProfileVersion: line.voiceProfileVersion,
            audioId: remapOpt(assetMap, line.audioId),
            startMs: line.startMs,
            endMs: line.endMs,
          });
        }
      }
    }

    if (st.timeline) {
      const remappedClips = st.timeline.clips.flatMap((clip) => {
        if (clip.assetId && !assetMap.has(clip.assetId)) return [];
        return [{
          ...clip,
          id: randomUUID(),
          assetId: clip.assetId ? assetMap.get(clip.assetId)! : null,
          shotId: clip.shotId ? (shotMap.get(clip.shotId) ?? null) : null,
        }];
      });
      await tx.insert(storyTimelines).values({
        storyId: newStoryId,
        composition: { ...st.timeline, clips: remappedClips },
        updatedBy: ownerId,
      });
    }
  }

  return {
    coverAssetId: remapOpt(assetMap, snapshot.coverAssetId),
    masterStyleAssetId: remapOpt(assetMap, snapshot.creativeConfig?.masterStyleAssetId),
  };
}
