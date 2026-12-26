import { getDatabase } from "@/db/client";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { readReferralDashboard } from "@/modules/referral/service";

export function GET() {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    return readReferralDashboard(getDatabase(), account.id, account.name);
  });
}
