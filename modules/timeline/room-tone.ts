import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { locations, locationVersions, scenes, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { quoteInput } from "@/modules/generation/contracts";
import { resolveAvailableModel } from "@/modules/generation/provider-availability";
import { createQuote, submitJob } from "@/modules/generation/service";
import { editUniverseContent } from "@/modules/universe/service";

/**
 * Generates a continuous loopable Room-Tone / Environmental Ambience bed via ElevenLabs SFX
 * tailored to the story/scene's canonical Location Bible so Sequencer cuts never suffer from
 * abrupt room-tone silence drops between adjacent AI video clips.
 */
export async function queueContinuousRoomToneBed(
  actorId: string,
  storyId: string,
  input: {
    sceneId?: string;
    durationSeconds?: number;
    customAmbienceNote?: string;
    providerProcessingAccepted?: true;
    idempotencyKey: string;
  },
) {
  const db = getDatabase();
  const [storyRow] = await db
    .select({
      id: stories.id,
      title: stories.title,
      universeId: stories.universeId,
      ownerUserId: universes.ownerUserId,
    })
    .from(stories)
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(stories.id, storyId), isNull(stories.deletedAt), isNull(universes.deletedAt)))
    .limit(1);
  if (!storyRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  // Only universe owner can spend credits on generation jobs (matching createQuote ownership guard)
  if (storyRow.ownerUserId !== actorId) {
    throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  }
  const planLimits = await editUniverseContent(actorId, storyRow.universeId, async (_tx, limits) => {
    if (!limits.sequencer) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    return limits;
  }, false);

  const sfxModel = await resolveAvailableModel(db, {
    kind: "audio",
    preferredCodes: ["audio-sfx", "audio-nexabot-sfx"],
    allowedModelCodes: planLimits.allowedModelCodes,
    predicate: (m) => m.capabilities.audioCategory === "sfx",
  });
  if (!sfxModel) {
    throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
  }

  const [targetScene] = await db
    .select({
      id: scenes.id,
      title: scenes.title,
      locationVersionId: scenes.locationVersionId,
    })
    .from(scenes)
    .where(
      and(
        eq(scenes.storyId, storyId),
        ...(input.sceneId ? [eq(scenes.id, input.sceneId)] : []),
        isNull(scenes.deletedAt),
      ),
    )
    .orderBy(asc(scenes.position))
    .limit(1);

  let locationSummary = "";
  if (targetScene?.locationVersionId) {
    const [loc] = await db
      .select({
        name: locations.name,
        description: locationVersions.description,
        details: locationVersions.details,
      })
      .from(locationVersions)
      .innerJoin(locations, eq(locations.id, locationVersions.locationId))
      .where(eq(locationVersions.id, targetScene.locationVersionId))
      .limit(1);
    if (loc) {
      const sound = typeof loc.details?.sound === "string" ? loc.details.sound : "";
      const weather = typeof loc.details?.weather === "string" ? loc.details.weather : "";
      const space = typeof loc.details?.space === "string" ? loc.details.space : "";
      locationSummary = [loc.name, space, weather, sound, loc.description.slice(0, 120)].filter(Boolean).join(", ");
    }
  }

  const seconds = Math.max(5, Math.min(22, Math.round(input.durationSeconds ?? 15)));
  const prompt = [
    "Seamless loopable subtle cinematic room tone and environmental ambience bed",
    locationSummary ? `for ${locationSummary}` : `for ${storyRow.title}`,
    input.customAmbienceNote?.trim() ? `(${input.customAmbienceNote.trim()})` : "",
    "gentle consistent air texture, natural foley floor, strictly zero music, zero dialogue, zero sudden impacts.",
  ].filter(Boolean).join(" ");

  const quote = await createQuote(
    db,
    actorId,
    quoteInput.parse({
      universeId: storyRow.universeId,
      kind: "audio",
      modelCode: sfxModel.code,
      ...(input.providerProcessingAccepted ? { providerProcessingAccepted: true } : {}),
      parameters: {
        feature: "editor",
        storyId,
        ...(targetScene ? { sceneId: targetScene.id } : {}),
        prompt: prompt.slice(0, 480),
        durationSeconds: seconds,
        loop: true,
        title: `Room Tone Bed · ${targetScene?.title ?? storyRow.title}`.slice(0, 110),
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
    prompt,
    durationSeconds: seconds,
  };
}
