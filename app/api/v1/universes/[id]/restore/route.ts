import { accountMutation } from "@/lib/auth/api";
import { universeId } from "@/modules/universe/schemas";
import { setUniverseState } from "@/modules/universe/service";

export function POST(request: Request, context: RouteContext<"/api/v1/universes/[id]/restore">) {
  return accountMutation(request, async (ownerId) =>
    setUniverseState(ownerId, universeId.parse((await context.params).id), "restore", new URL(request.url).searchParams.get("private") === "true"));
}
