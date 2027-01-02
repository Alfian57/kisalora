import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import { queueBridgeStartFrame } from "@/modules/generation/pixel-tools";
import { universeId } from "@/modules/universe/schemas";

const bridgeStartInput = z.strictObject({
  endFrameAssetId: z.uuid().optional(),
  secondsEarlier: z.number().int().min(2).max(12).default(4),
  bridgeNote: z.string().trim().max(400).optional(),
  visiblePropInHand: z.string().trim().max(120).optional(),
  modelCode: z.string().trim().min(1).max(40).optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/shots/[id]/bridge-start-frame">,
) {
  return accountMutation(request, async (ownerId) => {
    const shotId = universeId.parse((await context.params).id);
    const key = idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    const body = bridgeStartInput.parse(await readJson(request, 32_000));
    return queueBridgeStartFrame(getDatabase(), ownerId, shotId, body, key);
  }, 202);
}
