import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import { generationJobs, generationQuotes, scenes, shots, storedImages } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import type { shotContinuity } from "@/modules/story/continuity";
import { castIds, type ContinuityWarning } from "@/modules/story/production";
import { estimateSpeechMs, motionRisks, MAX_RELAY_GENERATIONS } from "@/modules/story/video-guardrails";
import { getModelRegistryEntry } from "./model-registry";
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
  nativeAudio?: boolean;
  direction: string;
  context: Context;
}): Promise<ContinuityWarning[]> {
  const { context } = input;
  const warnings: ContinuityWarning[] = [];
  const warn = (code: ContinuityWarning["code"], before?: string, after?: string) => {
    const id = createHash("sha256").update(JSON.stringify([
      "video-preflight-v1", input.universeId, context?.stamp, input.modelCode, input.refs,
      input.endId, input.audioId, input.videoId, input.durationSeconds, input.nativeAudio, input.direction, code, before, after,
    ])).digest("hex");
    warnings.push({ id, code, before, after, acknowledged: false });
  };
  const first = input.refs[0];
  if (context && input.refs.length > 1 && input.refs.some((id) =>
    id === context.shot.production.pictureId || id === context.candidateTail)) warn("referenceComposition");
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
  const modelCaps = getModelRegistryEntry(input.modelCode)?.capabilities;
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
    return warnings;
  }
  if (context && first !== context.shot.production.pictureId && first !== context.previousTailFrameId) warn("referenceComposition");
  const duration = input.durationSeconds ?? 5;
  const risk = motionRisks(input.direction, duration);
  if (risk.extreme) warn("cameraMotion");
  if (risk.freeze || risk.complex || (context && Math.abs(context.shot.durationMs - duration * 1000) > 500)) warn("pacing");
  if (input.nativeAudio && context?.dialogue.some((line) =>
    estimateSpeechMs(line.text, line.spokenLanguage) > duration * 1000 || line.endMs > duration * 1000)) warn("dialogueTiming");
  if (input.nativeAudio) warn("nativeAudio");
  if (input.nativeAudio && context && (castIds(context.shot).length > 1
    || new Set(context.dialogue.map((line) => line.speaker)).size > 1)) warn("speakerRisk");
  return warnings;
}
