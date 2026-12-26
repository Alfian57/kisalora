import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import { enqueueScene } from "@/modules/generation/scene-generator";

export function POST(request: Request, context: RouteContext<"/api/v1/stories/[id]/generate-scene/preview">) {
  return accountMutation(request, async (ownerId) => {
    const input = z.strictObject({ quoteId: z.uuid() }).parse(await readJson(request));
    return enqueueScene(ownerId, z.uuid().parse((await context.params).id), input.quoteId,
      idempotencyKey.parse(request.headers.get("Idempotency-Key")));
  }, 202);
}
