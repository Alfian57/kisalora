import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { runShotKeyframeQa } from "@/modules/story/keyframe-qa";

const keyframeQaInput = z.strictObject({
  assetId: z.uuid().optional(),
  useVision: z.boolean().default(false),
  providerProcessingAccepted: z.boolean().optional(),
});

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (actorId) => {
    await enforceDbRateLimit({
      key: `keyframe-qa:${actorId}`,
      max: 20,
      windowSeconds: 60,
    });
    const shotId = z.uuid().parse((await params).id);
    const hasJson = request.headers.get("content-type")?.toLowerCase().includes("application/json");
    const body = hasJson ? keyframeQaInput.parse(await readJson(request, 32_000)) : { useVision: false };
    return runShotKeyframeQa(actorId, shotId, body);
  });
}
