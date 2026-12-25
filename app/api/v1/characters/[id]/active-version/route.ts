import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { activateCharacterVersion } from "@/modules/story/references";
import { activateCharacterVersionInput } from "@/modules/story/schemas";
import { universeId } from "@/modules/universe/schemas";

export function PATCH(request: Request, context: RouteContext<"/api/v1/characters/[id]/active-version">) {
  return accountMutation(request, async (actorId) => {
    const id = universeId.parse((await context.params).id);
    const body = activateCharacterVersionInput.parse(await readJson(request, 4_096));
    return activateCharacterVersion(actorId, id, body.versionId);
  });
}
