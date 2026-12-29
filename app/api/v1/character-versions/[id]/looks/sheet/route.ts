import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { generateCharacterLookbookSheet } from "@/modules/generation/character-slot";
import { idempotencyKey } from "@/modules/generation/contracts";
import { universeId } from "@/modules/universe/schemas";

const lookbookSheetInput = z.strictObject({
  lookIndices: z.array(z.number().int().min(0).max(47)).min(1).max(4).optional(),
  modelCode: z.string().trim().min(1).max(40).optional(),
  quoteOnly: z.boolean().optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/character-versions/[id]/looks/sheet">,
) {
  return accountMutation(request, async (ownerId) => {
    const versionId = universeId.parse((await context.params).id);
    const body = lookbookSheetInput.parse(await readJson(request));
    const key = body.quoteOnly
      ? undefined
      : idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    return generateCharacterLookbookSheet(getDatabase(), ownerId, {
      versionId,
      lookIndices: body.lookIndices,
      modelCode: body.modelCode,
      quoteOnly: body.quoteOnly,
      idempotencyKey: key,
      providerProcessingAccepted: body.providerProcessingAccepted,
    });
  }, 202);
}
