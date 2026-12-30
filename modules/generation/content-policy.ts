import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import type { Database, Transaction } from "@/db/connect";
import { storedImages, voiceProfiles, voiceProfileVersions } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getDeploymentName } from "@/lib/config";
import { findCuratedVoice } from "@/modules/voice/catalog";
import { ELEVENLABS_VOICE_NAME_TO_ID } from "./providers/elevenlabs";

const restrictedModels = new Set(["audio-voice-changer", "audio-dubbing", "video-lipsync"]);
export const LIVE_SYNTHETIC_POLICY = "dodo-2026-12-v1-live";
export const MOCK_SYNTHETIC_POLICY = "dodo-2026-12-v1-mock";

export function isRestrictedMediaModel(modelCode: string) {
  return restrictedModels.has(modelCode);
}

export function modelPermittedByContentPolicy(modelCode: string, live: boolean) {
  if (!isRestrictedMediaModel(modelCode)) return true;
  // These features can be exercised using deterministic mock media. Live offerings need written approval.
  return live ? process.env.DODO_RESTRICTED_MEDIA_APPROVED === "true" : getDeploymentName() !== "production";
}

export function assertModelContentPolicy(modelCode: string, live: boolean) {
  if (!modelPermittedByContentPolicy(modelCode, live)) throw new ApiError(403, "CONTENT_POLICY_VIOLATION", "errors.contentPolicyViolation");
}

export async function mediaHasSyntheticProvenance(
  db: Database | Transaction, ownerId: string, universeId: string, assetIds: readonly string[], live: boolean,
) {
  const ids = [...new Set(assetIds)];
  if (ids.length === 0) return true;
  const rows = await db.select({ id: storedImages.id }).from(storedImages).where(and(
    inArray(storedImages.id, ids), eq(storedImages.ownerUserId, ownerId), eq(storedImages.universeId, universeId),
    eq(storedImages.syntheticPolicyVersion, live ? LIVE_SYNTHETIC_POLICY : MOCK_SYNTHETIC_POLICY),
    or(
      isNotNull(storedImages.generationJobId),
      isNotNull(storedImages.parentAssetId),
      eq(storedImages.renderSource, "extract"),
    ),
    isNotNull(storedImages.sha256), isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt),
  ));
  return rows.length === ids.length;
}

export async function assertRestrictedMediaInputs(
  db: Database | Transaction, ownerId: string, universeId: string, modelCode: string, assetIds: readonly string[], live: boolean, requireSynthetic = false,
) {
  assertModelContentPolicy(modelCode, live);
  if (!isRestrictedMediaModel(modelCode) && !requireSynthetic) return;
  if (!assetIds.length || !await mediaHasSyntheticProvenance(db, ownerId, universeId, assetIds, live)) {
    throw new ApiError(422, "CONTENT_POLICY_VIOLATION", "errors.contentPolicyViolation");
  }
}

export function isCuratedVoiceId(raw: string) {
  const value = raw.trim();
  return value.toLowerCase() === "default" || Boolean(findCuratedVoice(value))
    || Boolean(ELEVENLABS_VOICE_NAME_TO_ID[value.toLowerCase()]) || Object.values(ELEVENLABS_VOICE_NAME_TO_ID).includes(value);
}

export async function assertPermittedVoiceIds(
  db: Database | Transaction, universeId: string, voiceIds: ReadonlyArray<string | null | undefined>, live: boolean,
) {
  const custom = [...new Set(voiceIds.filter((value): value is string => Boolean(value && !isCuratedVoiceId(value))))];
  if (!custom.length) return;
  const rows = await db.select({ voiceId: voiceProfileVersions.providerVoiceId }).from(voiceProfileVersions)
    .innerJoin(voiceProfiles, eq(voiceProfiles.id, voiceProfileVersions.profileId))
    .innerJoin(storedImages, eq(storedImages.id, voiceProfileVersions.sampleAssetId))
    .where(and(eq(voiceProfiles.universeId, universeId), inArray(voiceProfileVersions.providerVoiceId, custom),
      isNotNull(voiceProfileVersions.approvedAt), eq(storedImages.syntheticPolicyVersion, live ? LIVE_SYNTHETIC_POLICY : MOCK_SYNTHETIC_POLICY),
      isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt)));
  const allowed = new Set(rows.map((row) => row.voiceId));
  if (!custom.every((value) => allowed.has(value))) throw new ApiError(422, "UNSUPPORTED_VOICE", "errors.validation");
}
