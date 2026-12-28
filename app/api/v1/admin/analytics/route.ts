import { z } from "zod";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { analyticsRanges, getAdminAnalytics } from "@/modules/admin/analytics";

const querySchema = z.object({
  range: z.enum(analyticsRanges).default("30d"),
});

export function GET(request: Request) {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const url = new URL(request.url);
    const { range } = querySchema.parse({ range: url.searchParams.get("range") ?? "30d" });
    return getAdminAnalytics(range);
  });
}
