import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import { runPreProductionConsistencyTest } from "@/modules/generation/scene-preview";
import { universeId } from "@/modules/universe/schemas";

const consistencyTestInput = z.strictObject({
  characterVersionId: z.uuid().optional(),
  locationVersionId: z.uuid().optional(),
  durationSeconds: z.number().int().min(4).max(6).optional(),
  quoteOnly: z.boolean().optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/universes/[id]/consistency-test">,
) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    const body = consistencyTestInput.parse(await readJson(request));
    const key = body.quoteOnly ? undefined : idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    return runPreProductionConsistencyTest(getDatabase(), ownerId, id, body, key);
  }, 202);
}
