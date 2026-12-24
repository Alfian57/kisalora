import { eq } from "drizzle-orm";
import {
  characterReferenceSlots, characterRelationships, characters, characterVersions, dialogueLines, locationConnections, locations,
  locationVersions, scenes, shots, stories, storyTimelines, worldRecords, worldRecordVersions,
} from "@/db/schema";
import type { PlanLimits } from "@/modules/plans/catalog";
import { enforceCount, type Transaction } from "@/modules/plans/entitlements";
import { recordCharacterSnapshot } from "@/modules/story/character-history";
import {
  recordLocationSnapshot,
  recordStorySnapshot,
  recordTimelineSnapshot,
  recordWorldRecordSnapshot,
} from "@/modules/history/entity-history";
import {
  recordPlaceMapSnapshot,
  recordRelationshipMapSnapshot,
} from "@/modules/history/graph-asset-history";
import { compositionSchema, createClip, emptyComposition } from "@/modules/timeline/composition";
import { TEXT_PRESETS } from "@/modules/timeline/text";
import { copyDemoMedia } from "./demo-media";
import { verdantCopy, type SeededWorldCopy } from "./verdant-copy";

function textPreset(id: "title" | "lowerThird" | "cinematic" | "subtitle") {
  const found = TEXT_PRESETS.find((preset) => preset.id === id);
  if (!found) throw new Error(`Missing text preset: ${id}`);
  return found;
}

export async function seedVerdant(
  tx: Transaction, ownerId: string, universeId: string, language: string, limits: PlanLimits, written: string[],
) {
  const indonesian = new Intl.Locale(language).language === "id";
  const copy = indonesian ? verdantCopy.id : verdantCopy.en;

  enforceCount(copy.characters.length - 1, limits.characters);
  enforceCount(copy.locations.length - 1, limits.locations);
  enforceCount(0, limits.stories);
  enforceCount(copy.scenes.length - 1, limits.scenes);
  enforceCount(copy.shots.length - 1, limits.shots);

  const approvedAt = new Date();
  const media = await copyDemoMedia(tx, ownerId, universeId, limits, indonesian, written);

  // 1. Episode (created early so character arcs, relationships, places, and world codex can link to it)
  const [story] = await tx.insert(stories).values({
    universeId,
    title: copy.story.title,
    synopsis: copy.story.synopsis,
    language,
    season: 1,
    episode: 1,
  }).returning({ id: stories.id });

  // 2. Characters + approved visual versions + rich Personas & Episode 1 arcs
  const charIds = new Map<"elara" | "bram" | "kaelen", string>();
  const charVersionIds = new Map<"elara" | "bram" | "kaelen", string>();
  for (const item of copy.characters) {
    const [charRow] = await tx.insert(characters).values({
      universeId,
      name: item.name,
      graphX: item.graphX,
      graphY: item.graphY,
      persona: {
        ...item.persona,
        arcs: [{ storyId: story.id, ...item.arc }],
      },
    }).returning({ id: characters.id });

    const [versionRow] = await tx.insert(characterVersions).values({
      characterId: charRow.id,
      version: 1,
      label: indonesian ? "Versi Awal" : "Original",
      identity: item.identity,
      appearance: item.appearance,
      approvedAt,
      imageId: media.characters[item.key],
      profile: {
        ...item.profile,
        states: [{ storyId: story.id, ...item.episodeState }],
      },
    }).returning({ id: characterVersions.id });

    await tx.update(characters).set({ activeVersionId: versionRow.id }).where(eq(characters.id, charRow.id));

    charIds.set(item.key, charRow.id);
    charVersionIds.set(item.key, versionRow.id);

    const refs = media.characterRefs[item.key];
    const refNotes = indonesian
      ? {
          front: `Tampak depan penuh ${item.name} dalam pose berdiri netral untuk acuan proporsi dan kostum.`,
          back: `Tampak belakang penuh ${item.name} untuk konsistensi jubah, tali tas, dan potongan rambut.`,
          sideLeft: `Profil samping kiri ${item.name} untuk menjaga siluet wajah dan aksesori.`,
          sideRight: `Profil samping kanan ${item.name} menjaga keseimbangan proporsi tubuh dan detail sisi kanan.`,
          threeQuarter: `Sudut putar 45 derajat ${item.name} menampilkan kedalaman wajah dan lapisan busana.`,
          faceDetail: `Close-up wajah ${item.name} menonjolkan mata, rambut, tekstur kulit, dan ciri khas wajah.`,
          bodyDetail: `Detail postur, tangan, dan ciri fisik utama ${item.name} untuk konsistensi anatomi.`,
          outfitDetail: `Detail tekstur kain, gesper, liontin, dan properti utama yang selalu dikenakan ${item.name}.`,
          expression: `Variasi ekspresi emosi ${item.name} (tenang, fokus, terkejut, hangat) dengan struktur wajah identik.`,
          pose: `Pose aksi khas ${item.name} memperlihatkan gerak dinamis busana dan properti utama.`,
        }
      : {
          front: `Full-body front turnaround of ${item.name} in a neutral pose for proportions and silhouette consistency.`,
          back: `Full-body back turnaround of ${item.name} keeping cloak drape, straps, and hair volume consistent.`,
          sideLeft: `Left side profile turnaround of ${item.name} preserving facial profile and carried gear.`,
          sideRight: `Right side profile turnaround of ${item.name} balancing body proportions and right-side gear.`,
          threeQuarter: `Three-quarter 45-degree turnaround of ${item.name} capturing facial depth and layered garments.`,
          faceDetail: `Close-up face study of ${item.name} detailing eyes, hair strands, skin texture, and facial features.`,
          bodyDetail: `Proportion and posture reference of ${item.name}'s hands, build, and physical details.`,
          outfitDetail: `Close-up material and prop reference of ${item.name}'s clasp, fabrics, and signature accessories.`,
          expression: `Four-expression sheet of ${item.name} keeping identical facial structure across key emotions.`,
          pose: `Signature dynamic action pose of ${item.name} showcasing garment motion and iconic props.`,
        };
    const slotEntries = (
      [
        "front",
        "back",
        "sideLeft",
        "sideRight",
        "threeQuarter",
        "faceDetail",
        "bodyDetail",
        "outfitDetail",
        "expression",
        "pose",
      ] as const
    ).flatMap((slot) => {
      const assetId = refs[slot];
      return assetId ? [{ versionId: versionRow.id, slot, assetId, notes: refNotes[slot] }] : [];
    });
    if (slotEntries.length > 0) {
      await tx.insert(characterReferenceSlots).values(slotEntries);
    }
    await recordCharacterSnapshot(tx, {
      characterId: charRow.id,
      actorUserId: ownerId,
      changeType: "created",
      versionId: versionRow.id,
    });
  }

  // 3. Mature Character Relationships
  await tx.insert(characterRelationships).values(copy.relationships.map((rel) => ({
    universeId,
    sourceCharacterId: charIds.get(rel.source)!,
    targetCharacterId: charIds.get(rel.target)!,
    label: rel.label,
    reverseLabel: rel.reverseLabel,
    category: rel.category,
    direction: rel.direction,
    status: rel.status,
    strength: rel.strength,
    description: rel.description,
    storyLinks: [{ storyId: story.id, moment: rel.moment }],
  })));

  // 4. Locations (mapped on Place canvas) + Place Profiles + Approved Versions
  const locIds = new Map<"crossing" | "observatory" | "archive", string>();
  const locVersionIds = new Map<"crossing" | "observatory" | "archive", string>();
  for (const loc of copy.locations) {
    const [locRow] = await tx.insert(locations).values({
      universeId,
      name: loc.name,
      mapX: loc.mapX,
      mapY: loc.mapY,
      placeProfile: {
        ...loc.placeProfile,
        linkedCharacterIds: loc.linkedCharacters.map((key) => charIds.get(key)!),
        linkedStoryIds: [story.id],
      },
    }).returning({ id: locations.id });

    const [locVer] = await tx.insert(locationVersions).values({
      locationId: locRow.id,
      version: 1,
      description: loc.description,
      approvedAt,
      imageId: media.locations[loc.key],
      details: { space: loc.space, time: loc.time },
    }).returning({ id: locationVersions.id });

    locIds.set(loc.key, locRow.id);
    locVersionIds.set(loc.key, locVer.id);
  }

  // 5. Location Connections on the Place Map
  await tx.insert(locationConnections).values(copy.locationConnections.map((conn) => ({
    universeId,
    sourceLocationId: locIds.get(conn.source)!,
    targetLocationId: locIds.get(conn.target)!,
    label: conn.label,
    reverseLabel: conn.reverseLabel,
    category: conn.category,
    direction: conn.direction,
    status: conn.status,
    travelTime: conn.travelTime,
    description: conn.description,
    storyLinks: [{ storyId: story.id, moment: copy.story.title }],
  })));

  // 6. World Codex Records across 5 categories (style, prop, power, organization, lore)
  const worldRecordIds = new Map<SeededWorldCopy["key"], string>();
  let pendantVersionId = "";
  const worldRefImage: Record<SeededWorldCopy["key"], string> = {
    style: media.cover,
    pendant: media.shotImages[7],
    power: media.locations.archive,
    guild: media.characters.kaelen,
    lore: media.locations.observatory,
  };

  for (const rec of copy.worldRecords) {
    const [recordRow] = await tx.insert(worldRecords).values({
      universeId,
      kind: rec.kind,
      activeVersion: 1,
      profile: {
        ...rec.profile,
        linkedCharacterIds: rec.linkedCharacters.map((key) => charIds.get(key)!),
        linkedLocationIds: rec.linkedLocations.map((key) => locIds.get(key)!),
        linkedStoryIds: [story.id],
        relations: [],
      },
    }).returning({ id: worldRecords.id });

    const [verRow] = await tx.insert(worldRecordVersions).values({
      recordId: recordRow.id,
      version: 1,
      title: rec.title,
      description: rec.description,
      referenceId: worldRefImage[rec.key],
      approvedAt,
      details: rec.kind === "prop"
        ? { ...rec.details, ownerId: charIds.get("elara")!, locationId: locIds.get("archive")! }
        : rec.details,
    }).returning({ id: worldRecordVersions.id });

    worldRecordIds.set(rec.key, recordRow.id);
    if (rec.key === "pendant") pendantVersionId = verRow.id;
  }

  for (const rec of copy.worldRecords) {
    const related = copy.worldRelations
      .filter((rel) => rel.from === rec.key)
      .map((rel) => ({
        recordId: worldRecordIds.get(rel.to)!,
        label: rel.label,
        notes: rel.notes,
      }));
    if (related.length > 0) {
      await tx.update(worldRecords).set({
        profile: {
          ...rec.profile,
          linkedCharacterIds: rec.linkedCharacters.map((key) => charIds.get(key)!),
          linkedLocationIds: rec.linkedLocations.map((key) => locIds.get(key)!),
          linkedStoryIds: [story.id],
          relations: related,
        },
      }).where(eq(worldRecords.id, worldRecordIds.get(rec.key)!));
    }
  }

  // 7. Scenes (3) & Approved Storyboard Shots (8)
  const sceneIds: string[] = [];
  for (let i = 0; i < copy.scenes.length; i += 1) {
    const sc = copy.scenes[i];
    const [sceneRow] = await tx.insert(scenes).values({
      storyId: story.id,
      position: i + 1,
      title: sc.title,
      summary: sc.summary,
      locationVersionId: locVersionIds.get(sc.location)!,
    }).returning({ id: scenes.id });
    sceneIds.push(sceneRow.id);
  }

  type SeededShotDialogue = NonNullable<(typeof copy.shots)[number]["dialogue"]>;
  const perScenePos = [0, 0, 0];
  const seededShots: Array<{ id: string; startMs: number; durationMs: number; dialogue?: SeededShotDialogue }> = [];
  let timelineCursor = 0;

  for (let index = 0; index < copy.shots.length; index += 1) {
    const shot = copy.shots[index];
    perScenePos[shot.sceneIndex] += 1;
    const videoId = media.shotVideos[index];
    const [shotRow] = await tx.insert(shots).values({
      sceneId: sceneIds[shot.sceneIndex],
      position: perScenePos[shot.sceneIndex],
      title: shot.title,
      action: shot.action,
      camera: shot.camera,
      durationMs: shot.durationMs,
      characterVersionId: shot.character ? charVersionIds.get(shot.character)! : null,
      production: {
        pictureId: media.shotImages[index],
        ...(videoId ? { videoId } : {}),
        status: "approved" as const,
        props: shot.withProp && pendantVersionId
          ? [{ versionId: pendantVersionId, ownerId: charIds.get("elara")! }]
          : [],
      },
    }).returning({ id: shots.id });

    if (shot.dialogue) {
      await tx.insert(dialogueLines).values({
        storyId: story.id,
        shotId: shotRow.id,
        speaker: shot.dialogue.speaker,
        text: shot.dialogue.text,
        spokenLanguage: indonesian ? "id" : "en",
        voiceProfileCode: "default",
        voiceProfileVersion: 1,
        startMs: shot.dialogue.startMs,
        endMs: shot.dialogue.endMs,
      });
    }

    seededShots.push({
      id: shotRow.id,
      startMs: timelineCursor,
      durationMs: shot.durationMs,
      dialogue: shot.dialogue,
    });
    timelineCursor += shot.durationMs;
  }

  // 8. Multi-Track Cinematic Editor Timeline (V1, T1, C1, A1 Score + A2 Forest Ambience)
  const composition = emptyComposition();
  const titleStyle = textPreset("title");
  const lowerThirdStyle = textPreset("lowerThird");
  const cinematicStyle = textPreset("cinematic");
  const subtitleStyle = textPreset("subtitle");

  // Smooth time-of-day grading progression: Cool dusk (1-2) -> Warm lantern interior (3-4) -> Deep twilight mist (5-6) -> Nightfall sanctuary gold (7-8)
  const shotGrades = [
    { brightness: 0.01, contrast: 0.06, saturation: 0.04, temperature: -0.08, filter: "cinematic" as const, filterStrength: 0.35 },
    { brightness: 0, contrast: 0.08, saturation: 0.05, temperature: -0.04, filter: "cinematic" as const, filterStrength: 0.4 },
    { brightness: 0.02, contrast: 0.06, saturation: 0.08, temperature: 0.14, filter: "warm" as const, filterStrength: 0.35 },
    { brightness: 0.01, contrast: 0.07, saturation: 0.08, temperature: 0.1, filter: "warm" as const, filterStrength: 0.3 },
    { brightness: -0.03, contrast: 0.1, saturation: -0.06, temperature: -0.16, filter: "cool" as const, filterStrength: 0.42 },
    { brightness: -0.02, contrast: 0.09, saturation: -0.02, temperature: -0.1, filter: "cinematic" as const, filterStrength: 0.42 },
    { brightness: 0, contrast: 0.08, saturation: 0.06, temperature: 0.06, filter: "cinematic" as const, filterStrength: 0.38 },
    { brightness: 0.03, contrast: 0.06, saturation: 0.12, temperature: 0.18, filter: "warm" as const, filterStrength: 0.4 },
  ];

  // Clean cinematic transitions: dissolve for spatial bridges, fadeBlack for interior/exterior chapter shifts, match-on-action hard cuts (none) for 3->4 and 7->8
  const shotTransitions = [
    { kind: "none" as const, durationMs: 0 },
    { kind: "dissolve" as const, durationMs: 650 },
    { kind: "fadeBlack" as const, durationMs: 500 },
    { kind: "none" as const, durationMs: 0 },
    { kind: "fadeBlack" as const, durationMs: 500 },
    { kind: "fadeBlack" as const, durationMs: 650 },
    { kind: "dissolve" as const, durationMs: 600 },
    { kind: "none" as const, durationMs: 0 },
  ];

  // V1: Zero-black-edge Ken Burns (scale >= 1.04 when panning, or centered 1.00->1.04 on real MP4 clips)
  for (let i = 0; i < seededShots.length; i += 1) {
    const item = seededShots[i];
    const videoId = media.shotVideos[i];
    const assetId = videoId ?? media.shotImages[i];
    const isVideo = Boolean(videoId);
    const baseClip = createClip("V1", item.startMs, item.durationMs, assetId);
    composition.clips.push({
      ...baseClip,
      shotId: item.id,
      muted: false,
      gain: 0.9,
      fadeInMs: i === 0 ? 900 : 0,
      fadeOutMs: i === seededShots.length - 1 ? 1400 : 0,
      transitionIn: shotTransitions[i],
      color: shotGrades[i],
      keyframes: isVideo
        ? [
            { id: crypto.randomUUID(), timeMs: 0, easing: "easeInOut", scale: 1, x: 0, y: 0 },
            { id: crypto.randomUUID(), timeMs: item.durationMs, easing: "easeInOut", scale: 1.035, x: 0, y: 0 },
          ]
        : [
            { id: crypto.randomUUID(), timeMs: 0, easing: "easeInOut", scale: 1.04, x: -0.01, y: 0 },
            { id: crypto.randomUUID(), timeMs: item.durationMs, easing: "easeInOut", scale: 1.09, x: 0.01, y: 0 },
          ],
    });
  }

  // T1: Opening Title, Location Lower-Thirds, and Closing Card (computed dynamically from shot starts)
  const observatoryStart = (seededShots[1]?.startMs ?? 5500) + 600;
  const archiveStart = (seededShots[6]?.startMs ?? 34000) + 600;
  const closingStart = Math.max(0, timelineCursor - 3000);
  const exteriorOneEnd = (seededShots[2]?.startMs ?? 10500) + 100;
  const exteriorTwoStart = Math.max(0, (seededShots[4]?.startMs ?? 22000) - 700);
  composition.clips.push(
    {
      ...createClip("T1", 700, 3900, null, copy.titles.openingTitle),
      x: titleStyle.x,
      y: titleStyle.y,
      textStyle: titleStyle.style,
      animation: { in: { kind: "fade", durationMs: 700 }, out: { kind: "fade", durationMs: 700 } },
    },
    {
      ...createClip("T1", observatoryStart, 3200, null, copy.titles.observatoryLowerThird),
      x: lowerThirdStyle.x,
      y: lowerThirdStyle.y,
      textStyle: lowerThirdStyle.style,
      animation: { in: { kind: "slideRight", durationMs: 450 }, out: { kind: "fade", durationMs: 450 } },
    },
    {
      ...createClip("T1", archiveStart, 3200, null, copy.titles.archiveLowerThird),
      x: lowerThirdStyle.x,
      y: lowerThirdStyle.y,
      textStyle: lowerThirdStyle.style,
      animation: { in: { kind: "slideRight", durationMs: 450 }, out: { kind: "fade", durationMs: 450 } },
    },
    {
      ...createClip("T1", closingStart, 2800, null, copy.titles.closingCard),
      x: cinematicStyle.x,
      y: cinematicStyle.y,
      textStyle: cinematicStyle.style,
      animation: { in: { kind: "fade", durationMs: 600 }, out: { kind: "fade", durationMs: 700 } },
    },
  );

  // C1: Synced Dialogue Subtitles (3 spoken lines matching MP4 audio: Bram, Elara, Kaelen)
  for (const item of seededShots) {
    if (!item.dialogue) continue;
    composition.clips.push({
      ...createClip(
        "C1",
        item.startMs + item.dialogue.startMs,
        item.dialogue.endMs - item.dialogue.startMs,
        null,
        `${item.dialogue.speaker}: "${item.dialogue.text}"`,
      ),
      shotId: item.id,
      x: subtitleStyle.x,
      y: subtitleStyle.y,
      textStyle: subtitleStyle.style,
    });
  }

  // A1: Continuous Fantasy Ambient Score (gentle bed beneath clip audio)
  composition.clips.push({
    ...createClip("A1", 0, timelineCursor, media.ambientScore),
    gain: 0.35,
    fadeInMs: 1800,
    fadeOutMs: 2600,
  });

  // A2: Forest Stream & Twilight Breeze Soundscape with J-Cut reentry into outdoor scenes
  composition.clips.push(
    {
      ...createClip("A2", 0, exteriorOneEnd, media.forestAmbience),
      sourceMs: 0,
      gain: 0.22,
      fadeInMs: 1000,
      fadeOutMs: 900,
    },
    {
      ...createClip("A2", exteriorTwoStart, timelineCursor - exteriorTwoStart, media.forestAmbience),
      sourceMs: 12_000,
      gain: 0.2,
      fadeInMs: 900,
      fadeOutMs: 2200,
    },
  );

  const validated = compositionSchema.parse(composition);
  await tx.insert(storyTimelines).values({ storyId: story.id, composition: validated, updatedBy: ownerId });

  for (const locationId of locIds.values()) {
    await recordLocationSnapshot(tx, {
      locationId,
      actorUserId: ownerId,
      changeType: "created",
    });
  }
  for (const recordId of worldRecordIds.values()) {
    await recordWorldRecordSnapshot(tx, {
      recordId,
      actorUserId: ownerId,
      changeType: "created",
    });
  }
  await recordStorySnapshot(tx, {
    storyId: story.id,
    actorUserId: ownerId,
    changeType: "created",
    summary: copy.story.title,
  });
  await recordTimelineSnapshot(tx, {
    universeId,
    storyId: story.id,
    composition: validated,
    actorUserId: ownerId,
    changeType: "created",
  });
  await recordRelationshipMapSnapshot(tx, {
    universeId,
    actorUserId: ownerId,
    changeType: "created",
  });
  await recordPlaceMapSnapshot(tx, {
    universeId,
    actorUserId: ownerId,
    changeType: "created",
  });

  return media.cover;
}
