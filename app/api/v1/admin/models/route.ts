import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listModelVersions } from "@/modules/admin/models";

export function GET() {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    return listModelVersions();
  });
}
