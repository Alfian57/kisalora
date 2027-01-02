import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { cropAssetTelephoto } from "@/modules/generation/pixel-tools";
import { universeId } from "@/modules/universe/schemas";

const cropInput = z.strictObject({
  left: z.number().min(0),
  top: z.number().min(0),
  width: z.number().positive(),
  height: z.number().positive(),
  normalized: z.boolean().default(false),
  outputWidth: z.number().int().min(64).max(3840).optional(),
  outputHeight: z.number().int().min(64).max(2160).optional(),
  title: z.string().trim().max(120).optional(),
  attachToShotId: z.uuid().optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/assets/[id]/crop">,
) {
  return accountMutation(request, async (ownerId) => {
    const assetId = universeId.parse((await context.params).id);
    const body = cropInput.parse(await readJson(request, 32_000));
    return cropAssetTelephoto(getDatabase(), ownerId, assetId, body);
  }, 201);
}
