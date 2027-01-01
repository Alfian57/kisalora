import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import { queueKeyframeVariants } from "@/modules/generation/pixel-tools";
import { universeId } from "@/modules/universe/schemas";

const variantsInput = z.strictObject({
  mode: z.enum(["budget", "pro"]).default("budget"),
  variantCount: z.number().int().min(2).max(4).optional(),
  modelCode: z.string().trim().min(1).max(40).optional(),
  prompt: z.string().trim().max(1800).optional(),
  referenceVersionIds: z.array(z.uuid()).max(6).optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/shots/[id]/keyframe-variants">,
) {
  return accountMutation(request, async (ownerId) => {
    const shotId = universeId.parse((await context.params).id);
    const key = idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    const body = variantsInput.parse(await readJson(request, 32_000));
    return queueKeyframeVariants(getDatabase(), ownerId, shotId, body, key);
  }, 202);
}
