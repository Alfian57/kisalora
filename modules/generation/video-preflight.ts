import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import { generationJobs, generationQuotes, scenes, shots, storedImages } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import type { shotContinuity } from "@/modules/story/continuity";
import { castIds, type ContinuityWarning } from "@/modules/story/production";
import { analyzeSpatialShot, type SpatialStageLayout } from "@/modules/story/spatial-math";
import { scanProviderFilterRisk } from "@/modules/story/provider-filter-safety";
import {
  checkUpscaleFlickerRisk,
  detectCrowdMeltingRisk,
  detectFluidCollisionPhysicsRisk,
  detectHiddenPropExtraction,
  detectLipSyncAngleRisk,
  detectLocationDetailConflict,
  detectLogoMeltingRisk,
  detectNegativeSlowMoBackfire,
  detectOneChangeRuleViolation,
  detectReflectionPhysicsRisk,
  detectVehicleAnimalMotionRisk,
  detectWideLensFaceDistortionRisk,
  estimateActionDensity,
  estimateSpeechMs,
  motionRisks,
  MAX_RELAY_GENERATIONS,
} from "@/modules/story/video-guardrails";
import type { ImageEngineLock } from "@/modules/universe/creative-config";
import type { ReferenceRoleBinding, VideoInputMode } from "./contracts";
import { getModelRegistryEntry } from "./model-registry";
import type { ProviderAvailabilityMap } from "./provider-availability";
import { relayDepth } from "./relay-lineage";

type Context = Awaited<ReturnType<typeof shotContinuity>> | null;

export async function videoPreflight(tx: Transaction, input: {
  ownerId: string;
  universeId: string;
  kind: string;
  modelCode: string;
  refs: string[];
  endId: string | null;
  audioId: string | null;
  videoId: string | null;
  durationSeconds?: number;
  resolution?: string;
  nativeAudio?: boolean;
  videoInputMode?: VideoInputMode;
  referenceRoles?: ReferenceRoleBinding[];
  direction: string;
  context: Context;
  imageEngineLock?: ImageEngineLock;
  providerAvailability?: ProviderAvailabilityMap;
  locationInfo?: { description?: string; details?: Record<string, unknown>; spatialStage?: SpatialStageLayout } | null;
}): Promise<ContinuityWarning[]> {
  const { context } = input;
  const warnings: ContinuityWarning[] = [];
  const warn = (code: ContinuityWarning["code"], before?: string, after?: string) => {
    const id = createHash("sha256").update(JSON.stringify([
      "video-preflight-v2", input.universeId, context?.stamp, input.modelCode, input.refs,
      input.endId, input.audioId, input.videoId, input.durationSeconds, input.resolution,
      input.nativeAudio, input.videoInputMode, input.direction, code, before, after,
    ])).digest("hex");
    warnings.push({ id, code, before, after, acknowledged: false });
  };

  const registry = getModelRegistryEntry(input.modelCode);
  const modelCaps = registry?.capabilities;

  // Hard API contract guard: Vertex Veo strictly forbids combining referenceImages (>1 refs) with lastFrame (endId)
  if (
    input.kind === "video"
    && modelCaps?.operation === "vertex_veo"
    && input.endId
    && input.refs.length > 1
  ) {
    throw new ApiError(422, "INVALID_VIDEO_INPUT_MODE", "errors.invalidReference");
  }

  // Single-Engine Image Lock soft warning (prevents cross-engine style/palette drift across keyframes;
  // automatically suppressed if the locked provider was disabled by Admin so users are not nagged about an unavailable provider)
  if (input.kind === "image" && input.imageEngineLock?.enabled) {
    const lockedModel = input.imageEngineLock.lockedModelCode;
    const lockedReg = lockedModel ? getModelRegistryEntry(lockedModel) : undefined;
    const lockedProvider = input.imageEngineLock.lockedProvider ?? lockedReg?.provider ?? null;
    const lockedProviderEnabled = lockedProvider && input.providerAvailability
      ? input.providerAvailability[lockedProvider] !== false
      : true;
    if (lockedProviderEnabled) {
      const modelMismatch = Boolean(lockedModel && input.modelCode !== lockedModel);
      const providerMismatch = Boolean(lockedProvider && registry && registry.provider !== lockedProvider);
      if (modelMismatch || providerMismatch) {
        warn(
          "crossEngineStyleDrift",
          lockedModel ?? lockedProvider ?? undefined,
          `${input.modelCode} (${registry?.provider ?? "unknown"})`,
        );
      }
    }
  }

  // Provider safety false-positive pre-flight checker (both image and video)
  const filterRisk = scanProviderFilterRisk(input.direction);
  if (filterRisk.risky) {
    warn(
      "providerFilterRisk",
      filterRisk.findings.slice(0, 2).map((f) => f.phrase).join(", "),
      filterRisk.findings[0]?.safeAlternative,
    );
  }

  // Multi-character attribute-bleed advisory when 2+ characters share a shot without regional blocking
  if (context && castIds(context.shot).length >= 2) {
    const actors = context.shot.production.spatialBlocking?.actors ?? [];
    if (actors.length < 2) {
      warn(
        "multiCharacterBleedRisk",
        `${castIds(context.shot).length} cast members`,
        "bind Frame-Left/Frame-Right on Spatial Map or use 2-Pass Cast Staging",
      );
    }
  }

  // Location detail & spatial stage guardrails (applies to both image keyframes and video shots)
  const locConflict = detectLocationDetailConflict(input.direction, input.locationInfo);
  if (locConflict.conflict) {
    warn("locationDetailConflict", locConflict.before, locConflict.after);
  }
  const spatialStage = input.locationInfo?.spatialStage;
  const spatialBlocking = context?.shot.production.spatialBlocking;
  if (spatialStage && spatialBlocking) {
    const spatial = analyzeSpatialShot(spatialStage, spatialBlocking, input.direction);
    if (spatial.promptMentionsOffScreen.length > 0) {
      warn(
        "reverseAngleLandmarkError",
        "off-screen / behind camera",
        spatial.promptMentionsOffScreen.join(", "),
      );
    }
    if (spatial.occlusionRisks.length > 0) {
      warn(
        "foregroundOcclusionRisk",
        spatial.occlusionRisks[0]!.occluderName,
        spatial.occlusionRisks[0]!.actorName,
      );
    }
    if (spatial.anatomyMismatches.length > 0) {
      const m = spatial.anatomyMismatches[0]!;
      warn(
        "anatomyLeftRightMismatch",
        `${m.actorName} anatomical ${m.anatomicalSide} -> ${m.screenSide}`,
        m.promptContradiction,
      );
    }
    if (spatial.destinationRisks.length > 0) {
      const d = spatial.destinationRisks[0]!;
      warn(
        "wrongDestinationDirection",
        d.destinationName,
        d.expectedScreenDirection,
      );
    }
    if (spatial.eyelineMismatches.length > 0) {
      const e = spatial.eyelineMismatches[0]!;
      warn(
        "eyelineMismatch",
        `${e.actorName} -> ${e.targetName} (${e.expectedGaze})`,
        e.promptContradiction,
      );
    }
  }

  const first = input.refs[0];
  const intentionalMultiRef =
    input.videoInputMode === "reference_ingredients"
    || input.videoInputMode === "multi_angle_sequence"
    || Boolean(input.referenceRoles && input.referenceRoles.length > 1);
  if (
    context
    && !intentionalMultiRef
    && input.refs.length > 1
    && input.refs.some((id) => id === context.shot.production.pictureId || id === context.candidateTail)
  ) {
    warn("referenceComposition");
  }
  if (first && context?.candidateTail === first && context.previousTailFrameId !== first) warn("relayRisk");
  if (first && (input.kind === "video" || context) && await relayDepth(tx, input.universeId, first) >= MAX_RELAY_GENERATIONS) {
    warn("relayDepth");
  }
  if (input.kind !== "video") return warnings;

  const ids = [first, input.endId, input.audioId, input.videoId].filter((id): id is string => Boolean(id));
  const assets = ids.length ? await tx.select({
    id: storedImages.id, durationMs: storedImages.durationMs, width: storedImages.width, height: storedImages.height,
    parent: storedImages.parentAssetId,
  }).from(storedImages).where(and(eq(storedImages.ownerUserId, input.ownerId), eq(storedImages.universeId, input.universeId), inArray(storedImages.id, ids))) : [];
  const asset = (id?: string | null) => assets.find((row) => row.id === id);
  if (input.endId) {
    const start = asset(first);
    const end = asset(input.endId);
    const ratio = (a: typeof start) => a?.width && a.height ? a.width / a.height : null;
    const a = ratio(start);
    const b = ratio(end);
    const frameIds = [first, input.endId, start?.parent, end?.parent].filter((id): id is string => Boolean(id));
    const sourceShots = await tx.select({
      assetId: storedImages.id, title: shots.title, camera: shots.camera, location: scenes.locationVersionId,
    }).from(storedImages).innerJoin(generationJobs, eq(generationJobs.id, storedImages.generationJobId))
      .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
      .innerJoin(shots, eq(shots.id, generationQuotes.shotId)).innerJoin(scenes, eq(scenes.id, shots.sceneId))
      .where(and(eq(storedImages.ownerUserId, input.ownerId), eq(storedImages.universeId, input.universeId),
        inArray(storedImages.id, frameIds)));
    const startShot = sourceShots.find((row) => row.assetId === first || row.assetId === start?.parent);
    const endShot = sourceShots.find((row) => row.assetId === input.endId || row.assetId === end?.parent);
    const differentScene = startShot && endShot && startShot.location !== endShot.location;
    warn("framePair",
      a && b && Math.abs(a - b) > 0.15 ? `${start?.width}×${start?.height}` : differentScene ? `${startShot.title} · ${startShot.camera}` : undefined,
      a && b && Math.abs(a - b) > 0.15 ? `${end?.width}×${end?.height}` : differentScene ? `${endShot.title} · ${endShot.camera}` : undefined);
  }
  if (modelCaps?.requiresVideoInput || (modelCaps?.avatarMode && input.audioId)) {
    const audio = asset(input.audioId);
    const video = asset(input.videoId);
    if (modelCaps.requiresVideoInput && (!audio?.durationMs || !video?.durationMs)) {
      throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
    }
    if (audio?.durationMs && video?.durationMs && audio.durationMs > video.durationMs + 100) {
      throw new ApiError(422, "DIALOGUE_OUT_OF_RANGE", "errors.validation");
    }
    const matchingLines = context?.dialogue.filter((line) => line.audioId === input.audioId) ?? [];
    if (!context || castIds(context.shot).length !== 1 || matchingLines.length !== 1
      || matchingLines.some((line) => line.startMs > 100
        || line.speaker.trim().toLowerCase() !== context.castNames[0]?.trim().toLowerCase())
      || (input.videoId && input.videoId !== context.shot.production.videoId && !(context.shot.production.takeIds ?? []).includes(input.videoId))) warn("speakerRisk");
    if (audio?.durationMs && context && matchingLines.some((line) => audio.durationMs! > line.endMs - line.startMs + 100)) warn("dialogueTiming");
    const lipAngle = detectLipSyncAngleRisk(context?.shot.production.cameraAngle, context?.shot.camera);
    if (lipAngle.risky) {
      warn("lipSyncAngleRisk", context?.shot.production.cameraAngle ?? context?.shot.camera ?? "profile", "frontal or 3/4 medium close-up");
    }
    return warnings;
  }
  if (
    context
    && !intentionalMultiRef
    && first !== context.shot.production.pictureId
    && first !== context.previousTailFrameId
  ) {
    warn("referenceComposition");
  }
  const duration = input.durationSeconds ?? 5;
  const risk = motionRisks(input.direction, duration);
  if (risk.extreme) warn("cameraMotion");
  if (risk.freeze || risk.complex || (context && Math.abs(context.shot.durationMs - duration * 1000) > 500)) warn("pacing");

  // New production guardrails (soft warnings requiring acknowledgment)
  const hiddenProp = detectHiddenPropExtraction(input.direction);
  if (hiddenProp.risky) {
    warn("hiddenPropExtraction", hiddenProp.match, "hold prop visibly in start frame");
  }
  const density = estimateActionDensity(input.direction, duration, { hasStartEndFrames: Boolean(input.endId) });
  if (density.multiTurnPathRisk) {
    warn("multiTurnPathRisk", `${duration}s`, `>= ${density.recommendedMinSeconds}s or split shot`);
  }
  if (density.propMorphDurationRisk) {
    warn("propMorphDurationRisk", `${duration}s`, `>= ${density.recommendedMinSeconds}s`);
  }
  if (density.staticHoldCatchupRisk) {
    warn("staticHoldCatchupRisk", "static hold + start/end frame", "continuous gradual motion");
  }
  const oneChange = detectOneChangeRuleViolation(input.direction);
  if (oneChange.violated) {
    warn("oneChangeRuleViolation", oneChange.categories.join(" + "), "1-2 focused deltas");
  }
  if (checkUpscaleFlickerRisk(input.modelCode, input.resolution)) {
    warn("upscaleFlickerRisk", "1080p", "720p native");
  }
  const crowdRisk = detectCrowdMeltingRisk(input.direction);
  if (crowdRisk.risky) {
    warn("crowdMeltingRisk", crowdRisk.match, "shallow DOF / fewer extras");
  }
  const reflectionRisk = detectReflectionPhysicsRisk(input.direction);
  if (reflectionRisk.risky) {
    warn("reflectionPhysicsRisk", reflectionRisk.match, "oblique angle / soft bokeh reflection");
  }
  const fluidRisk = detectFluidCollisionPhysicsRisk(input.direction);
  if (fluidRisk.risky) {
    warn("fluidCollisionPhysicsRisk", fluidRisk.match, "tight insert cut or simpler physical beat");
  }
  const logoRisk = detectLogoMeltingRisk(input.direction);
  if (logoRisk.risky) {
    warn("logoMeltingRisk", logoRisk.match, "generate clean-plate video and overlay PNG logo on V2 in Sequencer");
  }
  const slowMoTrap = detectNegativeSlowMoBackfire(input.direction);
  if (slowMoTrap.risky) {
    warn("negativeSlowMoTrap", slowMoTrap.match, "use positive 'brisk real-time cadence' or Motion Tempo selector");
  }
  const vehicleAnimal = detectVehicleAnimalMotionRisk(input.direction);
  if (vehicleAnimal.risky) {
    warn("vehicleAnimalPhysicsRisk", vehicleAnimal.match, "frame tighter above wheel rims/hooves or use 4s tracking beat");
  }
  const wideFace = detectWideLensFaceDistortionRisk(
    context?.shot.production.cameraLens,
    context?.shot.production.cameraAngle,
    input.direction,
  );
  if (wideFace.risky) {
    warn("wideLensFaceDistortionRisk", context?.shot.production.cameraLens ?? "wide lens", "50mm / 85mm rectilinear lens");
  }

  if (input.nativeAudio && context?.dialogue.some((line) =>
    estimateSpeechMs(line.text, line.spokenLanguage) > duration * 1000 || line.endMs > duration * 1000)) warn("dialogueTiming");
  if (input.nativeAudio) warn("nativeAudio");
  if (input.nativeAudio && context && (castIds(context.shot).length > 1
    || new Set(context.dialogue.map((line) => line.speaker)).size > 1)) warn("speakerRisk");
  return warnings;
}
