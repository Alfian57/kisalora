import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { restoreCharacterHistory } from "@/modules/story/character-history";
import { universeId } from "@/modules/universe/schemas";

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/characters/[id]/history/[historyId]/restore">,
) {
  return accountMutation(request, async (actorId) => {
    const params = await context.params;
    const characterId = universeId.parse(params.id);
    const historyId = z.uuid().parse(params.historyId);
    return restoreCharacterHistory(actorId, characterId, historyId);
  });
}
