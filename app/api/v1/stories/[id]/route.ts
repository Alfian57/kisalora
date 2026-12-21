import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { editStory } from "@/modules/story/editing";
import { revisionInput, storyUpdate } from "@/modules/story/schemas";

export function PATCH(request: Request, context: RouteContext<"/api/v1/stories/[id]">) {
  return accountMutation(request, async (ownerId) => editStory(ownerId,
    z.uuid().parse((await context.params).id), storyUpdate.parse(await readJson(request, 512_000))));
}

export function DELETE(request: Request, context: RouteContext<"/api/v1/stories/[id]">) {
  return accountMutation(request, async (ownerId) => editStory(ownerId,
    z.uuid().parse((await context.params).id), revisionInput.parse(await readJson(request, 512_000))));
}
