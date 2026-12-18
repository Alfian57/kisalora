import { accountMutation } from "@/lib/auth/api";
import { ApiError } from "@/lib/api-error";
import { uploadMedia } from "@/modules/asset/service";
import { universeId } from "@/modules/universe/schemas";

export function POST(request: Request, context: RouteContext<"/api/v1/universes/[id]/media">) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    const type = new URL(request.url).searchParams.get("type");
    if (type !== "audio" && type !== "video") throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
    return uploadMedia(ownerId, id, request, type);
  }, 201);
}
