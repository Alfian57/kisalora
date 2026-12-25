import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiListResponse, readJson } from "@/lib/http";
import { universeId } from "@/modules/universe/schemas";
import { locationConnectionInput } from "@/modules/world/place-contracts";
import { createLocationConnection, listLocationConnections } from "@/modules/world/places";

export function GET(_request: Request, context: RouteContext<"/api/v1/universes/[id]/place-connections">) {
  return apiListResponse(async () => {
    const { id: actorId } = await requireApiAccount();
    const id = universeId.parse((await context.params).id);
    const items = await listLocationConnections(actorId, id);
    return { items, nextCursor: null };
  });
}

export function POST(request: Request, context: RouteContext<"/api/v1/universes/[id]/place-connections">) {
  return accountMutation(request, async (actorId) => {
    const id = universeId.parse((await context.params).id);
    const input = locationConnectionInput.parse(await readJson(request, 256_000));
    return createLocationConnection(actorId, id, input);
  }, 201);
}
