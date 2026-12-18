import { accountMutation } from "@/lib/auth/api";
import { approveImage } from "@/modules/asset/service";
import { universeId } from "@/modules/universe/schemas";

export function POST(request: Request, context: RouteContext<"/api/v1/asset-versions/[id]/approve">) {
  return accountMutation(request, async (ownerId) => {
    return approveImage(ownerId, universeId.parse((await context.params).id));
  });
}
