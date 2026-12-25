import { z } from "zod";
import { getDatabase } from "@/db/client";
import { referenceSlots } from "@/db/schema";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { generateCharacterReferenceSlot } from "@/modules/generation/character-slot";
import { universeId } from "@/modules/universe/schemas";

const slotGenerateInput = z.strictObject({
  slot: z.enum(referenceSlots),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/character-versions/[id]/references/generate">,
) {
  return accountMutation(request, async (ownerId) => {
    const versionId = universeId.parse((await context.params).id);
    const body = slotGenerateInput.parse(await readJson(request));
    return generateCharacterReferenceSlot(getDatabase(), ownerId, {
      versionId,
      slot: body.slot,
      providerProcessingAccepted: body.providerProcessingAccepted,
    });
  }, 202);
}
