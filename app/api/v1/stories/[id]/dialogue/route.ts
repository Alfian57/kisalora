import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiListResponse, readJson } from "@/lib/http";
import { createDialogueLine, listDialogueLines } from "@/modules/story/dialogue";
import { dialogueInput } from "@/modules/story/schemas";
import { universeId } from "@/modules/universe/schemas";

export function GET(_request: Request, context: RouteContext<"/api/v1/stories/[id]/dialogue">) {
  return apiListResponse(async () => ({ items: await listDialogueLines(
    (await requireApiAccount()).id, universeId.parse((await context.params).id),
  ), nextCursor: null }));
}

export function POST(request: Request, context: RouteContext<"/api/v1/stories/[id]/dialogue">) {
  return accountMutation(request, async (ownerId) =>
    createDialogueLine(ownerId, universeId.parse((await context.params).id), dialogueInput.parse(await readJson(request))),
  201);
}
