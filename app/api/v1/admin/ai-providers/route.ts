import { getDatabase } from "@/db/client";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { getAdminAiProvidersOverview } from "@/modules/admin/ai-providers";

export function GET() {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    return getAdminAiProvidersOverview(getDatabase());
  });
}
