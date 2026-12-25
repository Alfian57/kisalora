import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { saveTemplateInput } from "@/modules/universe/template-contracts";
import { listAvailableTemplates, saveUniverseAsTemplate } from "@/modules/universe/templates";

export function GET() {
  return apiResponse(async () => {
    const { id: userId } = await requireApiAccount();
    return listAvailableTemplates(userId);
  });
}

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) =>
    saveUniverseAsTemplate(ownerId, saveTemplateInput.parse(await readJson(request, 64_000))), 201);
}
