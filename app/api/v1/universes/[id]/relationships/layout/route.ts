import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { graphLayoutInput } from "@/modules/story/relationship-contracts";
import { saveRelationshipGraphLayout } from "@/modules/story/relationships";
import { universeId } from "@/modules/universe/schemas";

export function PATCH(request: Request, context: RouteContext<"/api/v1/universes/[id]/relationships/layout">) {
  return accountMutation(request, async (actorId) => {
    const id = universeId.parse((await context.params).id);
    const input = graphLayoutInput.parse(await readJson(request, 128_000));
    return saveRelationshipGraphLayout(actorId, id, input);
  });
}
