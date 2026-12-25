import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { adminOverview } from "@/modules/admin/overview";

export function GET() {
  return apiResponse(async () => {
    const { role } = await requireApiAdminAccount();
    return adminOverview(role);
  });
}
