import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { universeId } from "@/modules/universe/schemas";
import { shotInput } from "@/modules/story/schemas";
import { createShot } from "@/modules/story/service";

export function POST(request: Request, context: RouteContext<"/api/v1/scenes/[id]/shots">) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    return createShot(ownerId, id, shotInput.parse(await readJson(request, 256_000)));
  }, 201);
}
