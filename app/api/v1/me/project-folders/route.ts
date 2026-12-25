import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { createProjectFolder } from "@/modules/universe/hub";
import { projectFolderInput } from "@/modules/universe/preferences";

export function POST(request: Request) {
  return accountMutation(request, async (userId) => {
    const { name } = projectFolderInput.parse(await readJson(request));
    return createProjectFolder(userId, name);
  }, 201);
}
