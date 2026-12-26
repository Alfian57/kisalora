import { and, count, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { characterReferenceSlots, characters, characterVersions, generationJobs, referenceSlots, storedImages, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import {
  buildScopedIdempotencyKey,
  findExistingIdempotentJob,
  selectCharacterImageModel,
} from "@/modules/generation/character-slot";
import { idempotencyKey } from "@/modules/generation/contracts";
import { createQuote, listModels, submitJob } from "@/modules/generation/service";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { universeId } from "@/modules/universe/schemas";

const kitInput = z.strictObject({
  modelCode: z.string().trim().min(1).max(40).default("image-reference"),
  slots: z.array(z.enum(referenceSlots)).min(1).max(10).default([
    "front",
    "back",
    "sideLeft",
    "sideRight",
    "faceDetail",
    "bodyDetail",
  ]),
  providerProcessingAccepted: z.literal(true).optional(),
});

export async function POST(
  request: Request,
  context: RouteContext<"/api/v1/character-versions/[id]/reference-kit">,
) {
  return accountMutation(request, async (ownerId) => {
    const versionId = universeId.parse((await context.params).id);
    const key = idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    const body = kitInput.parse(await readJson(request));
    const db = getDatabase();

    const [entry] = await db
      .select({
        universeId: characters.universeId,
        projectLanguage: universes.projectLanguage,
        characterId: characters.id,
        characterName: characters.name,
        anchorImageId: characterVersions.imageId,
      })
      .from(characterVersions)
      .innerJoin(characters, eq(characters.id, characterVersions.characterId))
      .innerJoin(universes, eq(universes.id, characters.universeId))
      .where(
        and(
          eq(characterVersions.id, versionId),
          eq(universes.ownerUserId, ownerId),
          isNull(universes.deletedAt),
        ),
      );
    if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const [{ limits }, enabledModels, existingSlots] = await Promise.all([
      db.transaction((tx) => readEffectivePlan(tx, ownerId, new Date(), entry.universeId)),
      listModels(db),
      db
        .select({ slot: characterReferenceSlots.slot, assetId: characterReferenceSlots.assetId })
        .from(characterReferenceSlots)
        .where(eq(characterReferenceSlots.versionId, versionId)),
    ]);
    if (!limits.fullReferenceKit) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }

    const candidateAnchorId =
      existingSlots.find((s) => s.slot === "front")?.assetId ?? entry.anchorImageId;
    const [validAnchor] = candidateAnchorId
      ? await db
          .select({ id: storedImages.id })
          .from(storedImages)
          .where(and(
            eq(storedImages.id, candidateAnchorId),
            eq(storedImages.universeId, entry.universeId),
            eq(storedImages.assetType, "image"),
            isNotNull(storedImages.readyAt),
            isNotNull(storedImages.approvedAt),
            isNull(storedImages.archivedAt),
          ))
          .limit(1)
      : [];
    const anchorAssetId = validAnchor?.id ?? null;

    const uniqueSlots = [...new Set(body.slots)];
    const existingSet = new Set(existingSlots.map((s) => s.slot));
    const targetSlots = uniqueSlots.filter((slot) => !existingSet.has(slot));
    if (targetSlots.length === 0) {
      return { queued: [], failed: [], pendingSlots: [], anchorFirst: false, message: "All requested slots already populated." };
    }

    // Anchor-first consistency guard: if there is no approved front/anchor reference yet and "front" is requested,
    // generate "front" alone first so all subsequent turnaround views lock to the exact same character identity.
    if (!anchorAssetId && !targetSlots.includes("front")) {
      throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
    }
    const anchorFirst = !anchorAssetId && targetSlots.includes("front");
    const [{ activeJobCount }] = await db
      .select({ activeJobCount: count() })
      .from(generationJobs)
      .where(and(
        eq(generationJobs.ownerUserId, ownerId),
        inArray(generationJobs.status, ["QUEUED", "PROCESSING", "SAVING", "RECONCILIATION"]),
      ));
    const concurrencyBudget = Math.max(0, limits.jobs - Number(activeJobCount));
    const slotsToQueue = concurrencyBudget === 0 ? [] : anchorFirst
      ? ["front" as const]
      : targetSlots.slice(0, concurrencyBudget);
    const pendingSlots = targetSlots.filter((slot) => !slotsToQueue.includes(slot));

    const chosen = selectCharacterImageModel(
      enabledModels,
      limits.allowedModelCodes,
      anchorAssetId ? 1 : 0,
      anchorAssetId ? body.modelCode : "image-draft",
    );
    const useModel = chosen.code;
    const useRefs = anchorAssetId && (chosen.capabilities.maxReferences ?? 0) > 0 ? [anchorAssetId] : [];
    const folder = entry.projectLanguage === "id" ? "Karakter AI" : "AI Characters";
    const queued: Array<{ slot: string; jobId: string; status: string; creditsReserved: number }> = [];
    const failed: Array<{ slot: string; code: string }> = [];

    for (const slot of slotsToQueue) {
      try {
        const fullKey = buildScopedIdempotencyKey("refkit", [versionId, slot, key]);
        const existingJob = await findExistingIdempotentJob(db, ownerId, fullKey);
        if (existingJob) {
          queued.push({
            slot,
            jobId: existingJob.jobId,
            status: existingJob.status,
            creditsReserved: existingJob.creditsReserved,
          });
          continue;
        }
        const quote = await createQuote(db, ownerId, {
          universeId: entry.universeId,
          modelCode: useModel,
          kind: "image",
          providerProcessingAccepted: body.providerProcessingAccepted,
          referenceVersionIds: useRefs,
          parameters: {
            feature: "character",
            characterVersionId: versionId,
            targetSlot: slot,
            aspectRatio: "3:4",
            title: `${entry.characterName} — ${slot}`,
            folder,
          },
        });
        const job = await submitJob(
          db,
          ownerId,
          { quoteId: quote.quoteId, acknowledgedWarningIds: [] },
          fullKey,
        );
        queued.push({ slot, jobId: job.jobId, status: job.status, creditsReserved: job.creditsReserved });
      } catch (error) {
        const code = error instanceof ApiError ? error.code : "GENERATION_FAILED";
        failed.push({ slot, code });
        if (code === "JOB_LIMIT_REACHED" || code === "INSUFFICIENT_CREDITS" || code === "PLAN_LIMIT_REACHED") {
          break;
        }
      }
    }

    return { versionId, modelCode: useModel, queued, failed, pendingSlots, anchorFirst };
  }, 202);
}
