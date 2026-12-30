import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listPendingTemplateLibraryModeration } from "@/modules/template-library/service";

export function GET() {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const items = await listPendingTemplateLibraryModeration();
    return { items };
  });
}
