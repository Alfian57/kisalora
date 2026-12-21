import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { editCharacterDraft } from "@/modules/story/references";
import { characterVersionInput, revisionInput } from "@/modules/story/schemas";

const input = characterVersionInput.extend(revisionInput.shape);

export function PATCH(request: Request, context: RouteContext<"/api/v1/character-versions/[id]">) {
  return accountMutation(request, async (actorId) => editCharacterDraft(actorId,
    z.uuid().parse((await context.params).id), input.parse(await readJson(request, 256_000))));
}
