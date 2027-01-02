import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { idempotencyKey } from "@/modules/generation/contracts";
import { queueContinuousRoomToneBed } from "@/modules/timeline/room-tone";
import { universeId } from "@/modules/universe/schemas";

const roomToneInput = z.strictObject({
  sceneId: z.uuid().optional(),
  durationSeconds: z.number().int().min(5).max(22).optional(),
  customAmbienceNote: z.string().trim().max(240).optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/stories/[id]/timeline/room-tone">,
) {
  return accountMutation(request, async (actorId) => {
    await enforceDbRateLimit({
      key: `timeline:room-tone:${actorId}`,
      max: 15,
      windowSeconds: 300,
    });
    const storyId = universeId.parse((await context.params).id);
    const key = idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    const body = roomToneInput.parse(await readJson(request, 16_000));
    return queueContinuousRoomToneBed(actorId, storyId, { ...body, idempotencyKey: key });
  }, 202);
}
