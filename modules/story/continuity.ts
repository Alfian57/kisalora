import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import {
  characters,
  dialogueLines,
  characterVersions,
  generationQuotes,
  locationConnections,
  locations,
  locationVersions,
  scenes,
  shots,
  storedImages,
  stories,
  storyAcknowledgments,
  universes,
  worldRecords,
  worldRecordVersions,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import {
  analyzeSceneTransition,
  computeInheritedSceneState,
  type SceneTransitionDiagnosis,
} from "./continuity-bridge";
import { castIds, type ContinuityWarning } from "./production";
import { buildPrompt, buildShotDirectionSummary } from "./prompt";
import { analyzeSpatialShot, checkAxisLineCrossed } from "./spatial-math";
import {
  detectPostureScaleDrift,
  estimateSpeechMs,
  MAX_RELAY_GENERATIONS,
  propChanges,
  relayCompatible,
  screenDirectionReversed,
  shotCamera,
  shotCastChanged,
  shotScreenDirection,
} from "./video-guardrails";
import { relayDepth } from "@/modules/generation/relay-lineage";
import { sceneStateFields } from "./schemas";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export async function shotContinuity(
  tx: Transaction,
  ownerId: string,
  universeId: string,
  shotId: string,
  advanced: boolean,
) {
  const [current] = await tx
    .select({
      shot: shots,
      scene: scenes,
      story: stories,
      universe: {
        name: universes.name,
        genre: universes.genre,
        creativeConfig: universes.creativeConfig,
      },
    })
    .from(shots)
    .innerJoin(scenes, eq(scenes.id, shots.sceneId))
    .innerJoin(stories, eq(stories.id, scenes.storyId))
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(
      eq(shots.id, shotId),
      eq(stories.universeId, universeId),
      eq(universes.ownerUserId, ownerId),
      isNull(shots.deletedAt),
      isNull(scenes.deletedAt),
      isNull(stories.deletedAt),
      isNull(universes.deletedAt),
    ));
  if (!current) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const { shot, scene, story, universe } = current;

  const [location] = scene.locationVersionId
    ? await tx
        .select({
          id: locationVersions.id,
          locationId: locations.id,
          name: locations.name,
          imageId: locationVersions.imageId,
          description: locationVersions.description,
          details: locationVersions.details,
        })
        .from(locationVersions)
        .innerJoin(locations, eq(locations.id, locationVersions.locationId))
        .where(and(
          eq(locations.universeId, universeId),
          eq(locationVersions.id, scene.locationVersionId),
          isNotNull(locationVersions.approvedAt),
        ))
    : [];

  const ids = castIds(shot);
  const rows = ids.length
    ? await tx
        .select({ version: characterVersions, name: characters.name })
        .from(characterVersions)
        .innerJoin(characters, eq(characters.id, characterVersions.characterId))
        .where(and(
          inArray(characterVersions.id, ids),
          eq(characters.universeId, universeId),
          isNotNull(characterVersions.approvedAt),
        ))
    : [];
  const cast = rows.map(({ version, name }) => ({ ...version, name })).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));

  // ALWAYS resolve previous scene & prior shot so every user gets continuity relay & Bridge Diagnosis
  const [sameEpisode] = await tx
    .select()
    .from(scenes)
    .where(and(eq(scenes.storyId, story.id), lt(scenes.position, scene.position), isNull(scenes.deletedAt)))
    .orderBy(desc(scenes.position))
    .limit(1);
  const [priorEpisode] = !sameEpisode && story.season && story.episode
    ? await tx
        .select({ scene: scenes })
        .from(scenes)
        .innerJoin(stories, eq(stories.id, scenes.storyId))
        .where(and(
          eq(stories.universeId, universeId),
          isNull(stories.deletedAt),
          isNull(scenes.deletedAt),
          or(lt(stories.season, story.season), and(eq(stories.season, story.season), lt(stories.episode, story.episode))),
        ))
        .orderBy(desc(stories.season), desc(stories.episode), desc(scenes.position))
        .limit(1)
    : [];
  const previous = sameEpisode ?? priorEpisode?.scene;

  const [previousShot] = await tx
    .select()
    .from(shots)
    .where(and(eq(shots.sceneId, scene.id), lt(shots.position, shot.position), isNull(shots.deletedAt)))
    .orderBy(desc(shots.position))
    .limit(1);
  const [previousEnd] = previous && !previousShot
    ? await tx
        .select()
        .from(shots)
        .where(and(eq(shots.sceneId, previous.id), isNull(shots.deletedAt)))
        .orderBy(desc(shots.position))
        .limit(1)
    : [];
  const prior = previousShot ?? previousEnd;

  const [prevLocation] = previous?.locationVersionId
    ? await tx
        .select({
          id: locationVersions.id,
          locationId: locations.id,
          name: locations.name,
          description: locationVersions.description,
        })
        .from(locationVersions)
        .innerJoin(locations, eq(locations.id, locationVersions.locationId))
        .where(eq(locationVersions.id, previous.locationVersionId))
        .limit(1)
    : [];

  let locationConnectionNote: string | null = null;
  if (prevLocation && location && prevLocation.locationId !== location.locationId) {
    const [conn] = await tx
      .select({ label: locationConnections.label, description: locationConnections.description, travelTime: locationConnections.travelTime })
      .from(locationConnections)
      .where(and(
        eq(locationConnections.universeId, universeId),
        or(
          and(eq(locationConnections.sourceLocationId, prevLocation.locationId), eq(locationConnections.targetLocationId, location.locationId)),
          and(eq(locationConnections.sourceLocationId, location.locationId), eq(locationConnections.targetLocationId, prevLocation.locationId), eq(locationConnections.direction, "mutual")),
        ),
      ))
      .limit(1);
    if (conn) {
      locationConnectionNote = [conn.label, conn.travelTime, conn.description].filter(Boolean).join(" · ");
    }
  }

  const latest = advanced && cast.length
    ? await tx
        .selectDistinctOn([characterVersions.characterId], {
          id: characterVersions.id,
          characterId: characterVersions.characterId,
          version: characterVersions.version,
        })
        .from(characterVersions)
        .where(and(inArray(characterVersions.characterId, cast.map((person) => person.characterId)), isNotNull(characterVersions.approvedAt)))
        .orderBy(characterVersions.characterId, desc(characterVersions.version))
    : [];

  const propIds = shot.production.props?.map((item) => item.versionId) ?? [];
  const comparisonPropIds = [...new Set([...propIds, ...(prior?.production.props ?? []).map((item) => item.versionId)])];
  const props = comparisonPropIds.length
    ? await tx
        .select({ version: worldRecordVersions, active: worldRecords.activeVersion, archivedAt: worldRecords.archivedAt })
        .from(worldRecordVersions)
        .innerJoin(worldRecords, eq(worldRecords.id, worldRecordVersions.recordId))
        .where(and(eq(worldRecords.universeId, universeId), inArray(worldRecordVersions.id, comparisonPropIds), isNotNull(worldRecordVersions.approvedAt)))
        .orderBy(worldRecordVersions.id)
    : [];
  const holders = [...(prior?.production.props ?? []), ...(shot.production.props ?? [])]
    .flatMap((item) => (item.ownerId ? [item.ownerId] : []));
  const names = holders.length
    ? await tx
        .select({ id: characters.id, name: characters.name })
        .from(characters)
        .where(and(eq(characters.universeId, universeId), inArray(characters.id, holders)))
    : [];
  const media = [
    shot.production.videoId,
    shot.production.pictureId,
    ...(shot.production.takeIds ?? []),
    ...props.map(({ version }) => version.referenceId),
    ...cast.map((member) => member.imageId),
    location?.imageId,
  ].filter((value): value is string => Boolean(value));
  const archived = media.length
    ? await tx
        .select({ id: storedImages.id })
        .from(storedImages)
        .where(and(eq(storedImages.universeId, universeId), inArray(storedImages.id, media), isNotNull(storedImages.archivedAt)))
        .orderBy(storedImages.id)
    : [];
  const [latestLocation] = advanced && location
    ? await tx
        .select({ id: locationVersions.id })
        .from(locationVersions)
        .where(and(eq(locationVersions.locationId, location.locationId), isNotNull(locationVersions.approvedAt)))
        .orderBy(desc(locationVersions.version))
        .limit(1)
    : [];
  const [style] = await tx
    .select({
      title: worldRecordVersions.title,
      description: worldRecordVersions.description,
      details: worldRecordVersions.details,
      versionId: worldRecordVersions.id,
    })
    .from(worldRecords)
    .innerJoin(
      worldRecordVersions,
      and(eq(worldRecordVersions.recordId, worldRecords.id), eq(worldRecordVersions.version, worldRecords.activeVersion)),
    )
    .where(and(eq(worldRecords.universeId, universeId), eq(worldRecords.kind, "style"), isNotNull(worldRecordVersions.approvedAt), isNull(worldRecords.archivedAt)))
    .orderBy(desc(worldRecords.createdAt), desc(worldRecords.id))
    .limit(1);

  const dialogue = await tx.select().from(dialogueLines)
    .where(eq(dialogueLines.shotId, shot.id)).orderBy(dialogueLines.startMs, dialogueLines.id);
  const inheritedState = computeInheritedSceneState(previous?.after, scene.before);

  let bridgeDiagnosis: SceneTransitionDiagnosis | null = null;
  if (previous && !previousShot) {
    bridgeDiagnosis = analyzeSceneTransition(
      {
        id: previous.id,
        position: previous.position,
        title: previous.title,
        summary: previous.summary,
        transition: previous.transition,
        locationVersionId: previous.locationVersionId,
        locationId: prevLocation?.locationId ?? null,
        locationName: prevLocation?.name ?? null,
        locationDescription: prevLocation?.description ?? null,
        before: previous.before,
        after: previous.after,
        continuitySnapshot: previous.continuitySnapshot ?? {},
        lastShot: previousEnd
          ? {
              id: previousEnd.id,
              title: previousEnd.title,
              action: previousEnd.action,
              camera: previousEnd.camera,
              characterVersionId: previousEnd.characterVersionId,
              pictureId: previousEnd.production?.pictureId ?? null,
              videoId: previousEnd.production?.videoId ?? null,
              tailFrameAssetId: previousEnd.tailFrameAssetId ?? null,
              screenDirection: shotScreenDirection(previousEnd),
            }
          : null,
      },
      {
        id: scene.id,
        position: scene.position,
        title: scene.title,
        summary: scene.summary,
        transition: scene.transition,
        locationVersionId: scene.locationVersionId,
        locationId: location?.locationId ?? null,
        locationName: location?.name ?? null,
        locationDescription: location?.description ?? null,
        before: scene.before,
        after: scene.after,
        continuitySnapshot: scene.continuitySnapshot ?? {},
        firstShot: {
          id: shot.id,
          title: shot.title,
          action: shot.action,
          camera: shot.camera,
          characterVersionId: shot.characterVersionId,
          pictureId: shot.production?.pictureId ?? null,
          videoId: shot.production?.videoId ?? null,
          screenDirection: shotScreenDirection(shot),
        },
      },
      { locationConnectionNote },
    );
  }

  const stamp = hash([
    4,
    dialogue.map((line) => [line.id, line.revision]),
    cast.map((person) => [person.id, person.revision]),
    prior?.id,
    prior?.revision,
    archived,
    props.map(({ active, archivedAt }) => [active, archivedAt]),
    style?.versionId,
    shot.revision,
    scene.revision,
    story.revision,
    previous?.id,
    previous?.revision,
    latest,
    latestLocation?.id,
    advanced,
  ]);
  const existing = await tx
    .select({ id: storyAcknowledgments.warningId })
    .from(storyAcknowledgments)
    .where(and(eq(storyAcknowledgments.ownerId, ownerId), eq(storyAcknowledgments.shotId, shotId)));
  const acknowledged = new Set(existing.map(({ id }) => id));
  const warnings: ContinuityWarning[] = [];
  function warn(code: ContinuityWarning["code"], before?: string, after?: string, subject?: string) {
    const id = hash([shotId, stamp, code, before, after, subject]);
    warnings.push({ id, code, before, after, acknowledged: acknowledged.has(id) });
  }

  for (const line of dialogue) {
    if (estimateSpeechMs(line.text, line.spokenLanguage) > line.endMs - line.startMs) {
      warn("dialogueTiming", line.speaker, `${line.endMs - line.startMs} ms`, line.id);
    }
  }
  if (!location) warn("missingLocation");
  if (!cast.length) warn("missingCharacter");
  if (latestLocation && latestLocation.id !== location?.id) warn("staleLocation");
  if (archived.length) warn("archivedMedia");
  for (const person of cast) {
    const currentVer = latest.find(({ characterId }) => characterId === person.characterId);
    if (currentVer && currentVer.id !== person.id) {
      warn("staleCharacter", `${person.name} v${person.version}`, `v${currentVer.version}`, person.id);
    }
  }
  for (const { version, active, archivedAt } of props) {
    if (propIds.includes(version.id) && (archivedAt || (advanced && active !== version.version))) {
      warn("staleProp", `${version.title} v${version.version}`, archivedAt ? "—" : `v${active}`, version.id);
    }
    const prevProp = prior?.production.props?.find((item) => item.versionId === version.id);
    const nextProp = shot.production.props?.find((item) => item.versionId === version.id);
    if (!prevProp || !nextProp) continue;
    const describe = (item: typeof prevProp) => [version.title, names.find(({ id }) => id === item.ownerId)?.name, item.condition]
      .filter(Boolean).join(" · ");
    if (prevProp.ownerId !== nextProp.ownerId || prevProp.condition !== nextProp.condition) {
      warn("props", describe(prevProp), describe(nextProp), version.id);
    }
  }

  if (prior) {
    if (shotCastChanged(prior, shot)) warn("castTransition", prior.title, shot.title);
    if (screenDirectionReversed(shotScreenDirection(prior), shotScreenDirection(shot))) {
      warn("screenDirection", shotScreenDirection(prior), shotScreenDirection(shot));
    }
    for (const id of propChanges(prior, shot)) {
      const before = prior.production.props?.some((p) => p.versionId === id);
      const after = shot.production.props?.some((p) => p.versionId === id);
      if (before !== after) {
        const title = props.find((p) => p.version.id === id)?.version.title ?? id;
        warn("propDiscontinuity", before ? title : "—", after ? title : "—", id);
      }
    }
    if (prior.production.lighting && shot.production.lighting
      && prior.production.lighting.trim().toLowerCase() !== shot.production.lighting.trim().toLowerCase()) {
      warn("lighting", prior.production.lighting, shot.production.lighting);
    }
    // Posture & scale continuity across continuous same-scene shots
    if (previousShot && !shotCastChanged(prior, shot)) {
      const postureCheck = detectPostureScaleDrift(prior, shot);
      if (postureCheck.drifted) {
        warn("postureScaleDrift", postureCheck.before, postureCheck.after);
      }
      // 180-degree camera axis rule check when location has a spatialStage
      const axisCheck = checkAxisLineCrossed(
        location?.details?.spatialStage,
        prior.production.spatialBlocking,
        shot.production.spatialBlocking,
      );
      if (axisCheck.crossed) {
        warn("axisLineCrossed", `axis ${axisCheck.beforeSide}`, `axis ${axisCheck.afterSide}`);
      }
    }
  }

  // Deterministic spatial frustum, occlusion, anatomical left/right & destination checks
  const spatialStage = location?.details?.spatialStage;
  const spatialAnalysis = spatialStage && shot.production.spatialBlocking
    ? analyzeSpatialShot(spatialStage, shot.production.spatialBlocking, `${shot.visualPrompt} ${shot.action}`)
    : null;
  if (spatialAnalysis) {
    if (spatialAnalysis.promptMentionsOffScreen.length > 0) {
      warn("reverseAngleLandmarkError", "off-screen", spatialAnalysis.promptMentionsOffScreen.join(", "));
    }
    if (spatialAnalysis.occlusionRisks.length > 0) {
      warn("foregroundOcclusionRisk", spatialAnalysis.occlusionRisks[0]!.occluderName, spatialAnalysis.occlusionRisks[0]!.actorName);
    }
    if (spatialAnalysis.anatomyMismatches.length > 0) {
      const m = spatialAnalysis.anatomyMismatches[0]!;
      warn("anatomyLeftRightMismatch", `${m.actorName} (${m.anatomicalSide} -> ${m.screenSide})`, m.promptContradiction);
    }
    if (spatialAnalysis.destinationRisks.length > 0) {
      const d = spatialAnalysis.destinationRisks[0]!;
      warn("wrongDestinationDirection", d.destinationName, d.expectedScreenDirection);
    }
  }

  // Fixed loophole: no longer silently disabled by generic scene.transition text!
  if (previous && !previousShot) {
    const hasSpatialJump = bridgeDiagnosis?.issues.some((i) => i.axis === "spatial");
    if (hasSpatialJump) {
      warn("locationChanged", prevLocation?.name ?? previous.title, location?.name ?? scene.title);
    }
    const deliberateCut = Boolean(scene.continuitySnapshot?.cutGrammar && scene.continuitySnapshot.cutGrammar !== "continuous");
    if (!deliberateCut) {
      for (const field of sceneStateFields) {
        const before = previous.after[field]?.trim();
        const after = scene.before[field]?.trim();
        if (before && after && before.toLowerCase() !== after.toLowerCase()) {
          warn(field, before, after);
        }
      }
    }
  }

  const continuityAnchor = [
    shot.continuityMeta?.continuityWeave?.trim() || scene.continuitySnapshot?.bridgeArrivalNote?.trim() || "",
    previousShot
      ? `Prior shot context (completed): Shot ${previousShot.position} ("${previousShot.action}")`
      : previous
        ? `Following Scene ${previous.position} (${prevLocation?.name ?? previous.title}): "${previousEnd?.action ?? previous.summary}"`
        : "",
    !previousShot && locationConnectionNote ? `Spatial connection: ${locationConnectionNote}` : "",
    bridgeDiagnosis && bridgeDiagnosis.severity === "jump_detected" && shot.continuityMeta?.isBridgeShot && !shot.continuityMeta?.continuityWeave
      ? bridgeDiagnosis.suggestedArrivalWeave
      : "",
  ].filter(Boolean).join(". ");

  const shotDirection = buildShotDirectionSummary(shot, scene, {
    effectiveBeforeState: inheritedState.effectiveBefore,
    continuityWeave: shot.continuityMeta?.continuityWeave,
    locationSpace: location?.details?.space,
    axisSide: spatialAnalysis?.computedAxisSide ?? location?.details?.spatialStage?.defaultAxisSide ?? null,
  });

  const prompt = buildPrompt(
    shot,
    scene,
    story,
    cast,
    location,
    props.filter(({ version }) => propIds.includes(version.id)).map(({ version }) => version).sort((a, b) => propIds.indexOf(a.id) - propIds.indexOf(b.id)),
    style,
    {
      name: universe.name,
      genre: universe.genre,
      visualStyleDirective: universe.creativeConfig?.visualStyleDirective,
      continuityAnchor,
      effectiveBeforeState: inheritedState.effectiveBefore,
      locationConnections: locationConnectionNote ? [locationConnectionNote] : [],
    },
  );

  const priorScene = previousShot ? scene : previous;
  const candidateTail = prior?.production.videoId ? prior.tailFrameAssetId : prior?.production.pictureId ?? null;
  let previousTailFrameId: string | null = null;
  if (candidateTail && prior && priorScene && relayCompatible(prior, shot, priorScene, scene)) {
    const [asset] = await tx.select({ id: storedImages.id, parent: storedImages.parentAssetId }).from(storedImages)
      .where(and(eq(storedImages.id, candidateTail), eq(storedImages.ownerUserId, ownerId), eq(storedImages.universeId, universeId),
        eq(storedImages.assetType, "image"), isNotNull(storedImages.readyAt), isNotNull(storedImages.approvedAt), isNull(storedImages.archivedAt)));
    if (asset && (!prior.tailFrameAssetId || asset.parent === prior.production.videoId)
      && await relayDepth(tx, universeId, asset.id) < MAX_RELAY_GENERATIONS) previousTailFrameId = asset.id;
  }
  const rawAspect = style?.details?.aspectRatio;
  const defaultAspectRatio = rawAspect && ["1:1", "16:9", "9:16", "4:3", "3:4"].includes(rawAspect)
    ? (rawAspect as "1:1" | "16:9" | "9:16" | "4:3" | "3:4")
    : "16:9";

  return {
    stamp,
    warnings,
    shot,
    scene,
    location: location ?? null,
    spatialAnalysis,
    prior,
    candidateTail,
    dialogue,
    castNames: cast.map((person) => person.name),
    camera: shotCamera(shot),
    prompt,
    shotDirection,
    continuityAnchor,
    previousTailFrameId,
    inheritedState,
    bridgeDiagnosis,
    defaultAspectRatio,
  };
}

export async function acknowledgeShotQuote(
  tx: Transaction,
  quote: Pick<typeof generationQuotes.$inferSelect, "ownerUserId" | "universeId" | "shotId" | "contextDigest" | "kind">,
  acknowledgedIds: string[],
  advanced: boolean,
) {
  // Decouple Dialogue TTS audio from visual continuity warning blocks!
  if (!quote.shotId || quote.kind === "audio") return;
  const context = await shotContinuity(tx, quote.ownerUserId, quote.universeId, quote.shotId, advanced);
  if (context.stamp !== quote.contextDigest) throw new ApiError(409, "QUOTE_EXPIRED", "errors.quoteExpired");
  const required = context.warnings.filter((warning) => !warning.acknowledged);
  if (required.some((warning) => !acknowledgedIds.includes(warning.id))) {
    throw new ApiError(422, "CONTINUITY_WARNING", "errors.validation");
  }
  if (required.length) {
    await tx
      .insert(storyAcknowledgments)
      .values(required.map(({ id }) => ({ ownerId: quote.ownerUserId, shotId: quote.shotId!, warningId: id })))
      .onConflictDoNothing();
  }
}
