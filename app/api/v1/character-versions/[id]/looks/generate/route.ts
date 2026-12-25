import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { generateCharacterCustomLook } from "@/modules/generation/character-slot";
import { universeId } from "@/modules/universe/schemas";

const generateLookInput = z.strictObject({
  lookIndex: z.number().int().min(0).max(47),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/character-versions/[id]/looks/generate">,
) {
  return accountMutation(request, async (ownerId) => {
    const versionId = universeId.parse((await context.params).id);
    const body = generateLookInput.parse(await readJson(request));
    return generateCharacterCustomLook(getDatabase(), ownerId, {
      versionId,
      lookIndex: body.lookIndex,
      providerProcessingAccepted: body.providerProcessingAccepted,
    });
  }, 202);
}
