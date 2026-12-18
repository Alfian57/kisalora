import { accountMutation } from "@/lib/auth/api";
import { universeId } from "@/modules/universe/schemas";
import { approveCharacter } from "@/modules/story/references";

export function POST(request: Request, context: RouteContext<"/api/v1/character-versions/[id]/approve">) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    return approveCharacter(ownerId, id);
  });
}
