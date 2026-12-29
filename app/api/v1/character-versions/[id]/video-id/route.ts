import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { generateCharacterVideoId } from "@/modules/generation/character-slot";
import { idempotencyKey } from "@/modules/generation/contracts";
import { universeId } from "@/modules/universe/schemas";

const videoIdInput = z.strictObject({
  spokenLine: z.string().trim().max(200).optional(),
  durationSeconds: z.number().int().min(4).max(6).optional(),
  modelCode: z.string().trim().min(1).max(40).optional(),
  quoteOnly: z.boolean().optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/character-versions/[id]/video-id">,
) {
  return accountMutation(request, async (ownerId) => {
    const versionId = universeId.parse((await context.params).id);
    const body = videoIdInput.parse(await readJson(request));
    const key = body.quoteOnly ? undefined : idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    return generateCharacterVideoId(getDatabase(), ownerId, {
      versionId,
      spokenLine: body.spokenLine,
      durationSeconds: body.durationSeconds,
      modelCode: body.modelCode,
      quoteOnly: body.quoteOnly,
      idempotencyKey: key,
      providerProcessingAccepted: body.providerProcessingAccepted,
    });
  }, 202);
}
