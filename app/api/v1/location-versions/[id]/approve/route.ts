import { readJson } from "@/lib/http";
import { revisionInput } from "@/modules/story/schemas";
import { accountMutation } from "@/lib/auth/api";
import { universeId } from "@/modules/universe/schemas";
import { approveLocation } from "@/modules/story/references";

export function POST(request: Request, context: RouteContext<"/api/v1/location-versions/[id]/approve">) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    const input = request.body ? revisionInput.partial().parse(await readJson(request)) : {};
    return approveLocation(ownerId, id, input.revision);
  });
}
