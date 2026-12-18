import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiListResponse, readJson } from "@/lib/http";
import { universeId } from "@/modules/universe/schemas";
import { storyInput } from "@/modules/story/schemas";
import { createStory, listStories } from "@/modules/story/service";

export function GET(_request: Request, context: RouteContext<"/api/v1/universes/[id]/stories">) {
  return apiListResponse(async () => {
    const { id: ownerId } = await requireApiAccount();
    const id = universeId.parse((await context.params).id);
    const items = await listStories(ownerId, id);
    return { items, nextCursor: null };
  });
}

export function POST(request: Request, context: RouteContext<"/api/v1/universes/[id]/stories">) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    return createStory(ownerId, id, storyInput.parse(await readJson(request)));
  }, 201);
}
