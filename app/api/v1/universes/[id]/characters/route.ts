import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiListResponse, readJson } from "@/lib/http";
import { universeId } from "@/modules/universe/schemas";
import { characterInput } from "@/modules/story/schemas";
import { createCharacter, listReferences } from "@/modules/story/references";

export function GET(_request: Request, context: RouteContext<"/api/v1/universes/[id]/characters">) {
  return apiListResponse(async () => {
    const { id: ownerId } = await requireApiAccount();
    const id = universeId.parse((await context.params).id);
    const { characters: items } = await listReferences(ownerId, id);
    return { items, nextCursor: null };
  });
}

export function POST(request: Request, context: RouteContext<"/api/v1/universes/[id]/characters">) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    return createCharacter(ownerId, id, characterInput.parse(await readJson(request, 256_000)));
  }, 201);
}
