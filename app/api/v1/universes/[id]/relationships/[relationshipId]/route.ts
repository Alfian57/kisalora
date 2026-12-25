import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { relationshipIdSchema, relationshipUpdate } from "@/modules/story/relationship-contracts";
import { deleteCharacterRelationship, updateCharacterRelationship } from "@/modules/story/relationships";
import { universeId } from "@/modules/universe/schemas";

export function PATCH(request: Request, context: RouteContext<"/api/v1/universes/[id]/relationships/[relationshipId]">) {
  return accountMutation(request, async (actorId) => {
    const params = await context.params;
    const id = universeId.parse(params.id);
    const relationshipId = relationshipIdSchema.parse(params.relationshipId);
    const input = relationshipUpdate.parse(await readJson(request, 256_000));
    return updateCharacterRelationship(actorId, id, relationshipId, input);
  });
}

export function DELETE(request: Request, context: RouteContext<"/api/v1/universes/[id]/relationships/[relationshipId]">) {
  return accountMutation(request, async (actorId) => {
    const params = await context.params;
    const id = universeId.parse(params.id);
    const relationshipId = relationshipIdSchema.parse(params.relationshipId);
    return deleteCharacterRelationship(actorId, id, relationshipId);
  });
}
