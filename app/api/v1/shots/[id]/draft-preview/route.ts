import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import {
  promoteShotPreviewToProduction,
  quoteAndQueueShotDraftMotion,
} from "@/modules/generation/scene-preview";
import { universeId } from "@/modules/universe/schemas";

const draftPreviewInput = z.strictObject({
  action: z.enum(["generate", "promote"]).default("generate"),
  promoteKind: z.enum(["picture", "video"]).optional(),
  durationSeconds: z.number().int().min(2).max(6).optional(),
  prompt: z.string().trim().max(1400).optional(),
  quoteOnly: z.boolean().optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/shots/[id]/draft-preview">,
) {
  return accountMutation(request, async (ownerId) => {
    const shotId = universeId.parse((await context.params).id);
    const body = draftPreviewInput.parse(await readJson(request));
    if (body.action === "promote") {
      return promoteShotPreviewToProduction(ownerId, shotId, body.promoteKind ?? "picture");
    }
    const key = body.quoteOnly
      ? undefined
      : idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    return quoteAndQueueShotDraftMotion(getDatabase(), ownerId, shotId, body, key);
  }, 202);
}
