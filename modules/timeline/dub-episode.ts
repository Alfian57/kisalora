import "server-only";
import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { renderJobs, storedImages, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { quoteInput } from "@/modules/generation/contracts";
import { createQuote, submitJob } from "@/modules/generation/service";
import { editUniverseContent } from "@/modules/universe/service";

export const DUBBING_TARGET_LANGUAGES = [
  "en", "id", "ja", "ko", "es", "fr", "de", "pt", "zh", "ar", "hi",
] as const;

export type DubbingTargetLanguage = (typeof DUBBING_TARGET_LANGUAGES)[number];

/**
 * Wires ElevenLabs `audio-dubbing` directly into Sequencer:
 * Dubs either a selected audio/video clip asset OR the story's latest completed rendered MP4
 * into a target release language while preserving speaker voice tone and timing.
 */
export async function queueEpisodeDubbing(
  actorId: string,
  storyId: string,
  input: {
    targetLanguage: DubbingTargetLanguage;
    sourceLanguage?: string;
    sourceAssetId?: string;
    providerProcessingAccepted?: true;
    idempotencyKey: string;
  },
) {
  const db = getDatabase();
  const [storyRow] = await db
    .select({
      id: stories.id,
      title: stories.title,
      language: stories.language,
      universeId: stories.universeId,
      ownerUserId: universes.ownerUserId,
    })
    .from(stories)
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(stories.id, storyId), isNull(stories.deletedAt), isNull(universes.deletedAt)))
    .limit(1);
  if (!storyRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  if (storyRow.ownerUserId !== actorId) throw new ApiError(403, "FORBIDDEN", "errors.forbidden");

  await editUniverseContent(actorId, storyRow.universeId, async (_tx, limits) => {
    if (!limits.sequencer) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }, false);

  let assetId = input.sourceAssetId ?? null;
  if (!assetId) {
    const recentRenders = await db
      .select({ outputAssetId: renderJobs.outputAssetId, manifest: renderJobs.manifest })
      .from(renderJobs)
      .where(and(eq(renderJobs.universeId, storyRow.universeId), eq(renderJobs.status, "COMPLETED")))
      .orderBy(desc(renderJobs.createdAt))
      .limit(20);
    const matching = recentRenders.find((r) => r.manifest.storyId === storyId);
    assetId = matching?.outputAssetId ?? null;
  }
  if (!assetId) {
    throw new ApiError(409, "NO_SOURCE_MEDIA", "errors.validation");
  }

  const [asset] = await db
    .select({ id: storedImages.id, assetType: storedImages.assetType })
    .from(storedImages)
    .where(
      and(
        eq(storedImages.id, assetId),
        eq(storedImages.universeId, storyRow.universeId),
        eq(storedImages.ownerUserId, actorId),
        isNotNull(storedImages.readyAt),
        isNull(storedImages.archivedAt),
      ),
    )
    .limit(1);
  if (!asset || (asset.assetType !== "audio" && asset.assetType !== "video")) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }

  const sourceLang = (input.sourceLanguage || storyRow.language || "auto").slice(0, 12);
  const quote = await createQuote(
    db,
    actorId,
    quoteInput.parse({
      universeId: storyRow.universeId,
      kind: "audio",
      modelCode: "audio-dubbing",
      ...(input.providerProcessingAccepted ? { providerProcessingAccepted: true } : {}),
      parameters: {
        feature: "editor",
        storyId,
        ...(asset.assetType === "audio" ? { audioReferenceId: asset.id } : { videoReferenceId: asset.id }),
        sourceLanguage: sourceLang,
        targetLanguage: input.targetLanguage,
        title: `Dubbed (${input.targetLanguage.toUpperCase()}) · ${storyRow.title}`.slice(0, 120),
      },
      referenceVersionIds: [],
    }),
  );

  const job = await submitJob(
    db,
    actorId,
    { quoteId: quote.quoteId, acknowledgedWarningIds: [] },
    input.idempotencyKey,
  );

  return {
    quoteId: quote.quoteId,
    jobId: job.jobId,
    status: job.status,
    creditsReserved: quote.creditAmount,
    sourceAssetId: asset.id,
    targetLanguage: input.targetLanguage,
  };
}
