import { getDatabase } from "@/db/client";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listAdminFlaggedReferrals } from "@/modules/referral/service";

export function GET() {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    return listAdminFlaggedReferrals(getDatabase());
  });
}
