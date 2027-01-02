import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { generateSeamlessLoopAsset } from "@/modules/timeline/seamless-loop";
import { universeId } from "@/modules/universe/schemas";

const seamlessLoopInput = z.strictObject({
  mode: z.enum(["crossfade", "boomerang"]).default("crossfade"),
  crossfadeSeconds: z.number().min(0.25).max(2).optional(),
  title: z.string().trim().max(120).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/assets/[id]/seamless-loop">,
) {
  return accountMutation(request, async (ownerId) => {
    await enforceDbRateLimit({
      key: `asset:seamless-loop:${ownerId}`,
      max: 12,
      windowSeconds: 300,
    });
    const assetId = universeId.parse((await context.params).id);
    const body = seamlessLoopInput.parse(await readJson(request, 16_000));
    return generateSeamlessLoopAsset(getDatabase(), ownerId, assetId, body);
  }, 201);
}
