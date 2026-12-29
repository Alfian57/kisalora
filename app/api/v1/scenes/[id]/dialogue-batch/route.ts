import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import { queueSceneDialogueBatch } from "@/modules/generation/scene-preview";
import { universeId } from "@/modules/universe/schemas";

const dialogueBatchInput = z.strictObject({
  quoteOnly: z.boolean().optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/scenes/[id]/dialogue-batch">,
) {
  return accountMutation(request, async (ownerId) => {
    const sceneId = universeId.parse((await context.params).id);
    const body = dialogueBatchInput.parse(await readJson(request));
    const key = body.quoteOnly
      ? undefined
      : idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    return queueSceneDialogueBatch(getDatabase(), ownerId, sceneId, body, key);
  }, 202);
}
