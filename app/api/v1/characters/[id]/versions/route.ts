import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { addCharacterVersion } from "@/modules/story/references";
import { createCharacterVersionInput } from "@/modules/story/schemas";
import { universeId } from "@/modules/universe/schemas";

export function POST(request: Request, context: RouteContext<"/api/v1/characters/[id]/versions">) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    return addCharacterVersion(ownerId, id, createCharacterVersionInput.parse(await readJson(request, 256_000)));
  }, 201);
}
