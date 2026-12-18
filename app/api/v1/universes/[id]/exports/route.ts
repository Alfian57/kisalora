import { accountMutation } from "@/lib/auth/api";
import { universeId } from "@/modules/universe/schemas";
import { exportUniverse } from "@/modules/story/service";

export function POST(request: Request, context: RouteContext<"/api/v1/universes/[id]/exports">) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    return exportUniverse(ownerId, id);
  });
}
