import { adminMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { adminUpdateTemplateInput, templateIdSchema } from "@/modules/universe/template-contracts";
import { deleteGlobalTemplate, updateGlobalTemplate } from "@/modules/universe/templates";

export function PATCH(request: Request, context: RouteContext<"/api/v1/admin/templates/[id]">) {
  return adminMutation(request, async (adminId) => {
    const id = templateIdSchema.parse((await context.params).id);
    return updateGlobalTemplate(adminId, id, adminUpdateTemplateInput.parse(await readJson(request, 64_000)));
  });
}

export function DELETE(request: Request, context: RouteContext<"/api/v1/admin/templates/[id]">) {
  return adminMutation(request, async (adminId) => {
    const id = templateIdSchema.parse((await context.params).id);
    return deleteGlobalTemplate(adminId, id);
  });
}
