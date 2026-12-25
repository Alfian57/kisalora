import { adminMutation } from "@/lib/auth/api";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { adminCreateTemplateInput } from "@/modules/universe/template-contracts";
import { createGlobalTemplate, listAdminSourceUniverses, listAdminTemplates } from "@/modules/universe/templates";

export function GET() {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const [templates, universes] = await Promise.all([listAdminTemplates(), listAdminSourceUniverses()]);
    return { templates, universes };
  });
}

export function POST(request: Request) {
  return adminMutation(request, async (adminId) =>
    createGlobalTemplate(adminId, adminCreateTemplateInput.parse(await readJson(request, 128_000))), 201);
}
