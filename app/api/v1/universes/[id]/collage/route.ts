import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { buildAndPersistReferenceCollage } from "@/modules/generation/collage-builder";
import { universeId } from "@/modules/universe/schemas";

const collageInput = z.strictObject({
  assetIds: z.array(z.uuid()).min(2).max(4),
  title: z.string().trim().max(120).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/universes/[id]/collage">,
) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    const body = collageInput.parse(await readJson(request));
    return buildAndPersistReferenceCollage(getDatabase(), ownerId, id, body);
  }, 201);
}
