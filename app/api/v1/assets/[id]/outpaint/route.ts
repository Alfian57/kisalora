import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import { queueAssetOutpaint } from "@/modules/generation/outpaint";
import { universeId } from "@/modules/universe/schemas";

const outpaintInput = z.strictObject({
  targetAspect: z.enum(["9:16", "16:9", "1:1", "4:5"]).default("9:16"),
  prompt: z.string().trim().max(500).optional(),
  modelCode: z.string().trim().min(1).max(40).optional(),
  shotId: z.uuid().optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/assets/[id]/outpaint">,
) {
  return accountMutation(request, async (ownerId) => {
    const assetId = universeId.parse((await context.params).id);
    const key = idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    const body = outpaintInput.parse(await readJson(request, 32_000));
    return queueAssetOutpaint(getDatabase(), ownerId, assetId, body, key);
  }, 202);
}
