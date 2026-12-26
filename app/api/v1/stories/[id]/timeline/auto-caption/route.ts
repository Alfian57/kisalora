import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import { enqueueCaption } from "@/modules/generation/auto-caption-service";

export function POST(request: Request, context: RouteContext<"/api/v1/stories/[id]/timeline/auto-caption">) {
  return accountMutation(request, async (ownerId) => {
    const input = z.strictObject({ quoteId: z.uuid() }).parse(await readJson(request));
    return enqueueCaption(ownerId, z.uuid().parse((await context.params).id), input.quoteId,
      idempotencyKey.parse(request.headers.get("Idempotency-Key")));
  }, 202);
}
