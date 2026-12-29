import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import { queueShotMultiTakeOrChunk } from "@/modules/generation/multi-take";
import { universeId } from "@/modules/universe/schemas";

const takesBatchInput = z.strictObject({
  mode: z.enum(["multi_take", "auto_chunk"]).default("multi_take"),
  modelCode: z.string().trim().min(1).max(40).optional(),
  takeCount: z.number().int().min(2).max(3).optional(),
  durationSeconds: z.number().int().min(4).max(15).optional(),
  prompt: z.string().trim().max(1800).optional(),
  referenceVersionIds: z.array(z.uuid()).max(6).optional(),
  videoReferenceIds: z.array(z.uuid()).max(3).optional(),
  collageMode: z.boolean().optional(),
  contactShotLead: z.boolean().optional(),
  generateAudio: z.boolean().optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/shots/[id]/takes-batch">,
) {
  return accountMutation(request, async (ownerId) => {
    const shotId = universeId.parse((await context.params).id);
    const key = idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    const body = takesBatchInput.parse(await readJson(request));
    return queueShotMultiTakeOrChunk(getDatabase(), ownerId, shotId, body, key);
  }, 202);
}
