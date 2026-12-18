import { accountMutation } from "@/lib/auth/api";
import { uploadImage } from "@/modules/asset/service";
import { universeId } from "@/modules/universe/schemas";

export function POST(request: Request, context: RouteContext<"/api/v1/universes/[id]/uploads">) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    return uploadImage(ownerId, id, request);
  }, 201);
}
