import { z } from "zod";
import { getDatabase } from "@/db/client";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { analyticsRanges, getAdminAnalytics } from "@/modules/admin/analytics";
import { getRefundInsightsReport } from "@/modules/billing/refund-requests";

const querySchema = z.object({
  range: z.enum(analyticsRanges).default("30d"),
  dataset: z.enum(["onboarding", "revenue", "ai_models", "refunds"]).default("onboarding"),
});

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) return `"${safe.replaceAll('"', '""')}"`;
  return safe;
}

export async function GET(request: Request) {
  try {
    await requireApiAdminAccount();
    const url = new URL(request.url);
    const { range, dataset } = querySchema.parse({
      range: url.searchParams.get("range") ?? "30d",
      dataset: url.searchParams.get("dataset") ?? "onboarding",
    });
    let headers: string[] = [];
    let rows: unknown[][] = [];
    if (dataset === "refunds") {
      const insights = await getRefundInsightsReport(getDatabase(), range);
      headers = ["Submitted At (UTC+7)", "Email", "Reason Category", "Eligibility", "Status", "Kind", "Code", "Amount USD", "Refunded USD", "Network Reference", "Details"];
      rows = insights.recentFeedback.map((r) => [
        formatAppDateTime(r.createdAt, "en"),
        r.userEmail,
        r.reasonCategory,
        r.eligibilityTier,
        r.status,
        r.kind,
        r.productCode,
        (r.priceCents / 100).toFixed(2),
        r.refundedAmountCents !== null ? (r.refundedAmountCents / 100).toFixed(2) : "",
        r.networkReference ?? "",
        r.reasonDetails,
      ]);
    } else if (dataset === "onboarding") {
      const report = await getAdminAnalytics(range);
      headers = ["Completed At (UTC+7)", "Name", "Email", "Locale", "Discovery Source", "Source Detail", "Role", "Experience", "Primary Format", "Team Size", "Goal"];
      rows = report.recentOnboarding.map((r) => [
        formatAppDateTime(r.completedAt, "en"),
        r.name,
        r.email,
        r.locale,
        r.discoverySource,
        r.discoverySourceDetail,
        r.creatorRole,
        r.experienceLevel,
        r.primaryFormat,
        r.teamSize,
        r.primaryGoal ?? "",
      ]);
    } else if (dataset === "revenue") {
      const report = await getAdminAnalytics(range);
      headers = ["Date (Asia/Jakarta)", "Signups", "Subscription USD", "Top-Up USD", "Voucher Discount USD"];
      rows = report.revenueSeries.map((r) => [r.date, r.signups, r.subscriptionUsd, r.topupUsd, r.discountUsd]);
    } else {
      const report = await getAdminAnalytics(range);
      headers = ["Model Code", "Kind", "Jobs", "Failed Jobs", "Failure Rate %", "Credits Spent", "Est API Cost USD"];
      rows = report.aiModels.map((m) => [m.modelCode, m.kind, m.jobs, m.failedJobs, m.failureRatePct, m.creditsSpent, m.estimatedCostUsd]);
    }

    const csv = [headers.map(escapeCsvCell).join(","), ...rows.map((r) => r.map(escapeCsvCell).join(","))].join("\n");
    return new Response(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="kisalora-analytics-${dataset}-${range}.csv"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return apiResponse(async () => {
      await requireApiAdminAccount();
      throw error;
    });
  }
}
