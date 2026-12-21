import { accountMutation } from "@/lib/auth/api";
import { universeId } from "@/modules/universe/schemas";
import { setUniverseState } from "@/modules/universe/service";

export function POST(request: Request, context: RouteContext<"/api/v1/universes/[id]/archive">) {
  return accountMutation(request, async (ownerId) =>
    setUniverseState(ownerId, universeId.parse((await context.params).id), "archive"));
}
