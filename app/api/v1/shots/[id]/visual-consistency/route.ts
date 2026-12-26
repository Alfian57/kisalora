import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { analyzeShotVisualConsistency } from "@/modules/story/visual-consistency";

const visualConsistencyInput = z.strictObject({
  providerProcessingAccepted: z.boolean().optional(),
});

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (actorId) => {
    await enforceDbRateLimit({
      key: `visual-consistency:${actorId}`,
      max: 15,
      windowSeconds: 60,
    });
    const shotId = z.uuid().parse((await params).id);
    const hasJson = request.headers.get("content-type")?.toLowerCase().includes("application/json");
    const body = hasJson ? visualConsistencyInput.parse(await readJson(request)) : {};
    return analyzeShotVisualConsistency(actorId, shotId, {
      providerProcessingAccepted: body.providerProcessingAccepted,
    });
  });
}
