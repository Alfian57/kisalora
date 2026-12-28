import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import { quoteAndQueueWorldPropsSheet } from "@/modules/generation/scene-preview";
import { universeId } from "@/modules/universe/schemas";

const propsSheetInput = z.strictObject({
  propIds: z.array(z.uuid()).min(1).max(8).optional(),
  modelCode: z.string().trim().min(1).max(40).optional(),
  quoteOnly: z.boolean().optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/universes/[id]/props-sheet">,
) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    const body = propsSheetInput.parse(await readJson(request));
    const key = body.quoteOnly
      ? undefined
      : idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    return quoteAndQueueWorldPropsSheet(getDatabase(), ownerId, id, body, key);
  }, 202);
}
