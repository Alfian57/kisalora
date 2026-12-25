import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { updateProjectPreferences } from "@/modules/universe/hub";
import { projectPreferenceInput } from "@/modules/universe/preferences";
import { universeId } from "@/modules/universe/schemas";

export function PATCH(request: Request, context: RouteContext<"/api/v1/universes/[id]/preferences">) {
  return accountMutation(request, async (userId) => {
    const result = await updateProjectPreferences(userId, universeId.parse((await context.params).id),
      projectPreferenceInput.parse(await readJson(request)));
    return { universeId: result.universeId, folderId: result.folderId, favorite: result.favorite,
      lastMode: result.lastMode, lastStoryId: result.lastStoryId, playheadMs: result.playheadMs,
      selectedClipId: result.selectedClipId, lastOpenedAt: result.lastOpenedAt };
  });
}
