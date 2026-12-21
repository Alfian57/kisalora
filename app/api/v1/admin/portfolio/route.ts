import { adminMutation } from "@/lib/auth/api";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { moderationInput, moderatePortfolio, portfolioModerationQueue } from "@/modules/portfolio/service";

export function GET() {
  return apiResponse(async () => {
    const { role } = await requireApiAdminAccount();
    return portfolioModerationQueue(role);
  });
}

export function PATCH(request: Request) {
  return adminMutation(request, async (adminId) => {
    return moderatePortfolio("admin", moderationInput.parse(await readJson(request)), adminId);
  });
}
