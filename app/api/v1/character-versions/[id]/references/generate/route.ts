import { z } from "zod";
import { getDatabase } from "@/db/client";
import { referenceSlots } from "@/db/schema";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { generateCharacterReferenceSlot } from "@/modules/generation/character-slot";
import { idempotencyKey } from "@/modules/generation/contracts";
import { universeId } from "@/modules/universe/schemas";

const slotGenerateInput = z.strictObject({
  slot: z.enum(referenceSlots),
  accessoryItems: z.array(z.string().trim().min(1).max(120)).max(12).optional(),
  notes: z.string().trim().max(500).optional(),
  modelCode: z.string().trim().min(1).max(40).optional(),
  sheetMode: z.enum(["headless_3panel", "classic_turnaround"]).optional(),
  organicRealism: z.boolean().optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/character-versions/[id]/references/generate">,
) {
  return accountMutation(request, async (ownerId) => {
    const versionId = universeId.parse((await context.params).id);
    const key = idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    const body = slotGenerateInput.parse(await readJson(request));
    return generateCharacterReferenceSlot(getDatabase(), ownerId, {
      versionId,
      slot: body.slot,
      idempotencyKey: key,
      accessoryItems: body.accessoryItems,
      notes: body.notes,
      modelCode: body.modelCode,
      sheetMode: body.sheetMode,
      organicRealism: body.organicRealism,
      providerProcessingAccepted: body.providerProcessingAccepted,
    });
  }, 202);
}
