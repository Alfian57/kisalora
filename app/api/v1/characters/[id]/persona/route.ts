import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { personaUpdateInput } from "@/modules/story/persona";
import { updateCharacterPersona } from "@/modules/story/relationships";
import { universeId } from "@/modules/universe/schemas";

export function PATCH(request: Request, context: RouteContext<"/api/v1/characters/[id]/persona">) {
  return accountMutation(request, async (actorId) => {
    const id = universeId.parse((await context.params).id);
    const input = personaUpdateInput.parse(await readJson(request, 256_000));
    return updateCharacterPersona(actorId, id, input);
  });
}
