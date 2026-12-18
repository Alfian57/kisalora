import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { deleteDialogueLine, updateDialogueLine } from "@/modules/story/dialogue";
import { dialogueUpdate } from "@/modules/story/schemas";
import { universeId } from "@/modules/universe/schemas";

export function PATCH(request: Request, context: RouteContext<"/api/v1/dialogue/[id]">) {
  return accountMutation(request, async (ownerId) =>
    updateDialogueLine(ownerId, universeId.parse((await context.params).id), dialogueUpdate.parse(await readJson(request))),
  );
}

export function DELETE(request: Request, context: RouteContext<"/api/v1/dialogue/[id]">) {
  return accountMutation(request, async (ownerId) =>
    deleteDialogueLine(ownerId, universeId.parse((await context.params).id)),
  );
}
