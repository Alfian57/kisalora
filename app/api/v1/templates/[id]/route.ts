import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { templateIdSchema, updateTemplateInput } from "@/modules/universe/template-contracts";
import { deletePersonalTemplate, updatePersonalTemplate } from "@/modules/universe/templates";

export function PATCH(request: Request, context: RouteContext<"/api/v1/templates/[id]">) {
  return accountMutation(request, async (ownerId) => {
    const id = templateIdSchema.parse((await context.params).id);
    return updatePersonalTemplate(ownerId, id, updateTemplateInput.parse(await readJson(request, 64_000)));
  });
}

export function DELETE(request: Request, context: RouteContext<"/api/v1/templates/[id]">) {
  return accountMutation(request, async (ownerId) => {
    const id = templateIdSchema.parse((await context.params).id);
    return deletePersonalTemplate(ownerId, id);
  });
}
