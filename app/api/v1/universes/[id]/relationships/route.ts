import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiListResponse, readJson } from "@/lib/http";
import { relationshipInput } from "@/modules/story/relationship-contracts";
import { createCharacterRelationship, listCharacterRelationships } from "@/modules/story/relationships";
import { universeId } from "@/modules/universe/schemas";

export function GET(_request: Request, context: RouteContext<"/api/v1/universes/[id]/relationships">) {
  return apiListResponse(async () => {
    const { id: actorId } = await requireApiAccount();
    const id = universeId.parse((await context.params).id);
    const items = await listCharacterRelationships(actorId, id);
    return { items, nextCursor: null };
  });
}

export function POST(request: Request, context: RouteContext<"/api/v1/universes/[id]/relationships">) {
  return accountMutation(request, async (actorId) => {
    const id = universeId.parse((await context.params).id);
    const input = relationshipInput.parse(await readJson(request, 256_000));
    return createCharacterRelationship(actorId, id, input);
  }, 201);
}
