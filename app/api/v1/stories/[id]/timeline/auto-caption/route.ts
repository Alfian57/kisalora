import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { autoCaptionInputSchema, generateAutoCaptions } from "@/modules/generation/auto-caption-service";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (ownerId) => {
    await enforceDbRateLimit({ key: `auto-caption:${ownerId}`, max: 10, windowSeconds: 60 });
    const storyId = z.uuid().parse((await params).id);
    const input = autoCaptionInputSchema.parse(await readJson(request, 32_768));
    return generateAutoCaptions(ownerId, storyId, input);
  });
}
