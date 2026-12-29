import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import { quoteAndQueueScenePreviewSheet } from "@/modules/generation/scene-preview";
import { universeId } from "@/modules/universe/schemas";

const previewSheetInput = z.strictObject({
  modelCode: z.string().trim().min(1).max(40).optional(),
  shotIds: z.array(z.uuid()).min(1).max(6).optional(),
  quoteOnly: z.boolean().optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/scenes/[id]/preview-sheet">,
) {
  return accountMutation(request, async (ownerId) => {
    const sceneId = universeId.parse((await context.params).id);
    const body = previewSheetInput.parse(await readJson(request));
    const key = body.quoteOnly
      ? undefined
      : idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    return quoteAndQueueScenePreviewSheet(getDatabase(), ownerId, sceneId, body, key);
  }, 202);
}
