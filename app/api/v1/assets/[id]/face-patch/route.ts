import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import { queueFaceDetailerPatch } from "@/modules/generation/pixel-tools";
import { universeId } from "@/modules/universe/schemas";

const facePatchInput = z.strictObject({
  box: z.strictObject({
    x: z.number().int().min(0),
    y: z.number().int().min(0),
    size: z.number().int().min(32).max(4096),
    featherPx: z.number().int().min(4).max(96).optional(),
  }),
  faceReferenceAssetId: z.uuid(),
  prompt: z.string().trim().max(600).optional(),
  modelCode: z.string().trim().min(1).max(40).optional(),
  shotId: z.uuid().optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/assets/[id]/face-patch">,
) {
  return accountMutation(request, async (ownerId) => {
    const assetId = universeId.parse((await context.params).id);
    const key = idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    const body = facePatchInput.parse(await readJson(request, 32_000));
    return queueFaceDetailerPatch(getDatabase(), ownerId, assetId, body, key);
  }, 202);
}
