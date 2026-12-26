import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listPendingMarketplaceModeration } from "@/modules/marketplace/service";

export function GET() {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const items = await listPendingMarketplaceModeration();
    return { items };
  });
}
