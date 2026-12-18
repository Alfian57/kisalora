import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { editScene } from "@/modules/story/editing";
import { revisionInput, sceneUpdate } from "@/modules/story/schemas";

export function PATCH(request: Request, context: RouteContext<"/api/v1/scenes/[id]">) {
  return accountMutation(request, async (ownerId) => editScene(ownerId,
    z.uuid().parse((await context.params).id), sceneUpdate.parse(await readJson(request))));
}

export function DELETE(request: Request, context: RouteContext<"/api/v1/scenes/[id]">) {
  return accountMutation(request, async (ownerId) => editScene(ownerId,
    z.uuid().parse((await context.params).id), revisionInput.parse(await readJson(request))));
}
