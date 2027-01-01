import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { idempotencyKey } from "@/modules/generation/contracts";
import { DUBBING_TARGET_LANGUAGES, queueEpisodeDubbing } from "@/modules/timeline/dub-episode";
import { universeId } from "@/modules/universe/schemas";

const dubEpisodeInput = z.strictObject({
  targetLanguage: z.enum(DUBBING_TARGET_LANGUAGES),
  sourceLanguage: z.string().trim().min(2).max(12).optional(),
  sourceAssetId: z.uuid().optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/stories/[id]/timeline/dub-episode">,
) {
  return accountMutation(request, async (actorId) => {
    await enforceDbRateLimit({
      key: `timeline:dub-episode:${actorId}`,
      max: 10,
      windowSeconds: 300,
    });
    const storyId = universeId.parse((await context.params).id);
    const key = idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    const body = dubEpisodeInput.parse(await readJson(request, 16_000));
    return queueEpisodeDubbing(actorId, storyId, { ...body, idempotencyKey: key });
  }, 202);
}
