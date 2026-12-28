import { and, count, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { characterReferenceSlots, characters, characterVersions, generationJobs, referenceSlots, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { generateCharacterReferenceSlot } from "@/modules/generation/character-slot";
import { idempotencyKey } from "@/modules/generation/contracts";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { universeId } from "@/modules/universe/schemas";

const kitInput = z.strictObject({
  modelCode: z.string().trim().min(1).max(40).default("image-seedream-lite"),
  slots: z.array(z.enum(referenceSlots)).min(1).max(10).default(["masterSheet"]),
  includeAccessories: z.boolean().optional(),
  accessoryItems: z.array(z.string().trim().min(1).max(120)).max(12).optional(),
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
        characterId: characters.id,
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

    const [{ limits }, existingSlots] = await Promise.all([
      db.transaction((tx) => readEffectivePlan(tx, ownerId, new Date(), entry.universeId)),
      db
        .select({ slot: characterReferenceSlots.slot, assetId: characterReferenceSlots.assetId })
        .from(characterReferenceSlots)
        .where(eq(characterReferenceSlots.versionId, versionId)),
    ]);

    const requestedSlots = [...body.slots];
    if (body.includeAccessories && !requestedSlots.includes("accessoriesSheet")) {
      requestedSlots.push("accessoriesSheet");
    }
    const uniqueSlots = [...new Set(requestedSlots)];
    const existingSet = new Set(existingSlots.map((s) => s.slot));
    const targetSlots = uniqueSlots.filter((slot) => !existingSet.has(slot));
    if (targetSlots.length === 0) {
      return {
        versionId,
        modelCode: body.modelCode,
        queued: [],
        failed: [],
        pendingSlots: [],
        anchorFirst: false,
        message: "All requested slots already populated.",
      };
    }

    // Consolidated 1-image masterSheet & accessoriesSheet are available to ALL plans (including Explorer).
    // Legacy multi-angle kits (>2 separate legacy slots) keep the fullReferenceKit gate.
    const hasLegacyBulkRequest =
      targetSlots.some((s) => s !== "masterSheet" && s !== "accessoriesSheet") && targetSlots.length > 2;
    if (hasLegacyBulkRequest && !limits.fullReferenceKit) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }

    const hasPrimaryAnchor = Boolean(
      existingSet.has("masterSheet") || existingSet.has("front") || entry.anchorImageId,
    );
    const anchorSlot = targetSlots.includes("masterSheet")
      ? ("masterSheet" as const)
      : targetSlots.includes("front")
        ? ("front" as const)
        : null;
    const anchorFirst = !hasPrimaryAnchor && anchorSlot !== null && targetSlots.length > 1;

    const [{ activeJobCount }] = await db
      .select({ activeJobCount: count() })
      .from(generationJobs)
      .where(
        and(
          eq(generationJobs.ownerUserId, ownerId),
          inArray(generationJobs.status, ["QUEUED", "PROCESSING", "SAVING", "RECONCILIATION"]),
        ),
      );
    const concurrencyBudget = Math.max(0, limits.jobs - Number(activeJobCount));
    const slotsToQueue =
      concurrencyBudget === 0
        ? []
        : anchorFirst && anchorSlot
          ? [anchorSlot]
          : targetSlots.slice(0, concurrencyBudget);
    const pendingSlots = targetSlots.filter((slot) => !slotsToQueue.includes(slot));

    const queued: Array<{ slot: string; jobId: string; status: string; creditsReserved: number }> = [];
    const failed: Array<{ slot: string; code: string }> = [];
    let resolvedModel = body.modelCode;

    for (const slot of slotsToQueue) {
      try {
        const result = await generateCharacterReferenceSlot(db, ownerId, {
          versionId,
          slot,
          idempotencyKey: `kit:${key}:${slot}`,
          accessoryItems: slot === "accessoriesSheet" ? body.accessoryItems : undefined,
          modelCode: body.modelCode,
          providerProcessingAccepted: body.providerProcessingAccepted,
        });
        resolvedModel = result.modelCode;
        queued.push({
          slot,
          jobId: result.jobId,
          status: result.status,
          creditsReserved: result.creditsReserved,
        });
      } catch (error) {
        const code = error instanceof ApiError ? error.code : "GENERATION_FAILED";
        failed.push({ slot, code });
        if (code === "JOB_LIMIT_REACHED" || code === "INSUFFICIENT_CREDITS" || code === "PLAN_LIMIT_REACHED") {
          break;
        }
      }
    }

    return { versionId, modelCode: resolvedModel, queued, failed, pendingSlots, anchorFirst };
  }, 202);
}
