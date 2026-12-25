import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { universeId } from "@/modules/universe/schemas";
import { worldProfileUpdateInput } from "@/modules/world/world-profile";
import { updateWorldRecordProfile } from "@/modules/world/service";

export function PATCH(request: Request, context: RouteContext<"/api/v1/world-records/[id]/profile">) {
  return accountMutation(request, async (actorId) => {
    const id = universeId.parse((await context.params).id);
    const input = worldProfileUpdateInput.parse(await readJson(request, 256_000));
    return updateWorldRecordProfile(actorId, id, input);
  });
}
