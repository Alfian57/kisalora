import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import {
  extractCharacterFaceOnlyCrop,
  generateSpoilerFreeVariantSheet,
  sliceCharacterAccessoriesGrid,
} from "@/modules/generation/pixel-tools";
import { universeId } from "@/modules/universe/schemas";

const actionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("extract"),
    rect: z.strictObject({
      left: z.number().int().min(0),
      top: z.number().int().min(0),
      width: z.number().int().min(32),
      height: z.number().int().min(32),
    }).optional(),
  }),
  z.strictObject({
    action: z.literal("slice_accessories"),
    cols: z.number().int().min(1).max(6).optional(),
    rows: z.number().int().min(1).max(6).optional(),
    labels: z.array(z.string().trim().min(1).max(120)).max(12).optional(),
  }),
  z.strictObject({
    action: z.literal("generate_variant"),
    variantName: z.string().trim().min(1).max(80),
    storyId: z.uuid().nullable().optional(),
    fromScenePosition: z.number().int().positive().max(999).nullable().optional(),
    toScenePosition: z.number().int().positive().max(999).nullable().optional(),
    excludedAccessories: z.array(z.string().trim().min(1).max(120)).max(16).default([]),
    includedAccessories: z.array(z.string().trim().min(1).max(120)).max(16).optional(),
    negativeLockText: z.string().trim().max(400).optional(),
    modelCode: z.string().trim().min(1).max(40).optional(),
    providerProcessingAccepted: z.literal(true).optional(),
  }),
]);

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/character-versions/[id]/face-only">,
) {
  return accountMutation(request, async (ownerId) => {
    const versionId = universeId.parse((await context.params).id);
    const body = actionSchema.parse(await readJson(request, 64_000));
    if (body.action === "extract") {
      return extractCharacterFaceOnlyCrop(getDatabase(), ownerId, versionId, body.rect);
    }
    if (body.action === "slice_accessories") {
      return sliceCharacterAccessoriesGrid(getDatabase(), ownerId, versionId, {
        cols: body.cols,
        rows: body.rows,
        labels: body.labels,
      });
    }
    const key = idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    return generateSpoilerFreeVariantSheet(getDatabase(), ownerId, versionId, {
      ...body,
      idempotencyKey: key,
    });
  }, 201);
}
