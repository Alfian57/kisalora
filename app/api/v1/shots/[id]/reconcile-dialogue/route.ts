import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { reconcileShotSpokenDialogue } from "@/modules/story/dialogue-reconcile";

const reconcileInput = z.strictObject({
  applyToScript: z.boolean().default(false),
  providerProcessingAccepted: z.boolean().optional(),
});

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (actorId) => {
    await enforceDbRateLimit({
      key: `reconcile-dialogue:${actorId}`,
      max: 15,
      windowSeconds: 60,
    });
    const shotId = z.uuid().parse((await params).id);
    const hasJson = request.headers.get("content-type")?.toLowerCase().includes("application/json");
    const body = hasJson ? reconcileInput.parse(await readJson(request, 16_000)) : { applyToScript: false };
    return reconcileShotSpokenDialogue(actorId, shotId, body);
  });
}
