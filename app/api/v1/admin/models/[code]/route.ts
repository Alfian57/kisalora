import { adminMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { modelUpdateInput, updateModel } from "@/modules/admin/models";

export function PATCH(request: Request, { params }: { params: Promise<{ code: string }> }) {
  return adminMutation(request, async (adminId) =>
    updateModel(adminId, (await params).code, modelUpdateInput.parse(await readJson(request))));
}
