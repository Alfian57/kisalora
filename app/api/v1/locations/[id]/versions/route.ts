import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { addLocationVersion } from "@/modules/story/references";
import { locationVersionInput } from "@/modules/story/schemas";
import { universeId } from "@/modules/universe/schemas";

export function POST(request: Request, context: RouteContext<"/api/v1/locations/[id]/versions">) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    return addLocationVersion(ownerId, id, locationVersionInput.parse(await readJson(request, 256_000)));
  }, 201);
}
