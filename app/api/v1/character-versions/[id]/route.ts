import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import {
  deleteCharacterVersion,
  editCharacterDraft,
  renameCharacterVersion,
} from "@/modules/story/references";
import {
  characterVersionInput,
  renameCharacterVersionInput,
  revisionInput,
} from "@/modules/story/schemas";

const fullEditInput = characterVersionInput.extend(revisionInput.shape);

export function PATCH(request: Request, context: RouteContext<"/api/v1/character-versions/[id]">) {
  return accountMutation(request, async (actorId) => {
    const versionId = z.uuid().parse((await context.params).id);
    const raw = await readJson(request, 256_000);
    const rename = renameCharacterVersionInput.safeParse(raw);
    if (rename.success) {
      return renameCharacterVersion(actorId, versionId, rename.data.label);
    }
    return editCharacterDraft(actorId, versionId, fullEditInput.parse(raw));
  });
}

export function DELETE(request: Request, context: RouteContext<"/api/v1/character-versions/[id]">) {
  return accountMutation(request, async (actorId) => {
    const versionId = z.uuid().parse((await context.params).id);
    return deleteCharacterVersion(actorId, versionId);
  });
}
