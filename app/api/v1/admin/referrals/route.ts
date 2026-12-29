import { z } from "zod";
import { getDatabase } from "@/db/client";
import { referralStatuses } from "@/db/schema";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listAdminFlaggedReferrals } from "@/modules/referral/service";

const statusQuery = z.enum(["flagged", "all", ...referralStatuses]).default("flagged");

export function GET(request: Request) {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const url = new URL(request.url);
    const status = statusQuery.parse(url.searchParams.get("status") ?? undefined);
    return listAdminFlaggedReferrals(getDatabase(), { status });
  });
}
