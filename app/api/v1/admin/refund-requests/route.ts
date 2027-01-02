import { getDatabase } from "@/db/client";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { analyticsRanges } from "@/modules/admin/analytics";
import { adminRefundListQuery } from "@/modules/billing/refund-contracts";
import { getRefundInsightsReport, listAdminRefundRequests } from "@/modules/billing/refund-requests";

export function GET(request: Request) {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const url = new URL(request.url);
    const db = getDatabase();
    if (url.searchParams.get("view") === "insights") {
      const rawRange = url.searchParams.get("range") ?? "30d";
      const range = analyticsRanges.includes(rawRange as (typeof analyticsRanges)[number])
        ? (rawRange as (typeof analyticsRanges)[number])
        : "30d";
      return getRefundInsightsReport(db, range);
    }
    const query = adminRefundListQuery.parse({
      status: url.searchParams.get("status") ?? undefined,
      reason: url.searchParams.get("reason") ?? undefined,
      eligibility: url.searchParams.get("eligibility") ?? undefined,
      q: url.searchParams.get("q") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    return listAdminRefundRequests(db, query);
  });
}
