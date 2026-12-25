import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { deleteProjectFolder, renameProjectFolder } from "@/modules/universe/hub";
import { projectFolderInput } from "@/modules/universe/preferences";
import { universeId } from "@/modules/universe/schemas";

type Context = RouteContext<"/api/v1/me/project-folders/[id]">;

export function PATCH(request: Request, context: Context) {
  return accountMutation(request, async (userId) => {
    const { name } = projectFolderInput.parse(await readJson(request));
    return renameProjectFolder(userId, universeId.parse((await context.params).id), name);
  });
}

export function DELETE(request: Request, context: Context) {
  return accountMutation(request, async (userId) =>
    deleteProjectFolder(userId, universeId.parse((await context.params).id)));
}
