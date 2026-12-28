import { z } from "zod";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { analyticsRanges, getAdminAnalytics } from "@/modules/admin/analytics";

const querySchema = z.object({
  range: z.enum(analyticsRanges).default("30d"),
  dataset: z.enum(["onboarding", "revenue", "ai_models"]).default("onboarding"),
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
    const report = await getAdminAnalytics(range);
    let headers: string[] = [];
    let rows: unknown[][] = [];

    if (dataset === "onboarding") {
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
      headers = ["Date (Asia/Jakarta)", "Signups", "Subscription USD", "Top-Up USD", "Voucher Discount USD"];
      rows = report.revenueSeries.map((r) => [r.date, r.signups, r.subscriptionUsd, r.topupUsd, r.discountUsd]);
    } else {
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
  } catch {
    return apiResponse(async () => {
      await requireApiAdminAccount();
      return { ok: false };
    });
  }
}
