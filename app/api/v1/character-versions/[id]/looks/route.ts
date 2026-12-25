import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { updateCharacterLooks } from "@/modules/story/references";
import { universeId } from "@/modules/universe/schemas";

const looksPayload = z.strictObject({
  looks: z.array(z.strictObject({
    kind: z.enum(["wardrobe", "expression", "pose"]),
    name: z.string().trim().min(1).max(120),
    imageId: z.uuid().nullable().optional(),
    referenceImageIds: z.array(z.uuid()).max(6).optional(),
    notes: z.string().trim().max(400).optional(),
  })).max(48),
});

export function PATCH(
  request: Request,
  context: RouteContext<"/api/v1/character-versions/[id]/looks">,
) {
  return accountMutation(request, async (actorId) => {
    const versionId = universeId.parse((await context.params).id);
    const { looks } = looksPayload.parse(await readJson(request, 256_000));
    return updateCharacterLooks(actorId, versionId, looks);
  });
}
