import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import { queueAssetMaskInpaint } from "@/modules/generation/multi-take";
import { universeId } from "@/modules/universe/schemas";

const inpaintInput = z.strictObject({
  maskBase64Png: z.string().min(32).max(11_000_000),
  prompt: z.string().trim().min(3).max(1500),
  modelCode: z.string().trim().min(1).max(40).optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/assets/[id]/inpaint">,
) {
  return accountMutation(request, async (ownerId) => {
    const assetId = universeId.parse((await context.params).id);
    const key = idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    const body = inpaintInput.parse(await readJson(request, 12_000_000));
    return queueAssetMaskInpaint(getDatabase(), ownerId, assetId, body, key);
  }, 202);
}
