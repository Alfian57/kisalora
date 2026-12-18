import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { universeId } from "@/modules/universe/schemas";
import { sceneInput } from "@/modules/story/schemas";
import { createScene } from "@/modules/story/service";

export function POST(request: Request, context: RouteContext<"/api/v1/stories/[id]/scenes">) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    return createScene(ownerId, id, sceneInput.parse(await readJson(request)));
  }, 201);
}
