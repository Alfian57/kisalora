import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { moderationInput, moderatePortfolio, portfolioModerationQueue } from "@/modules/portfolio/service";

export function GET() {
  return apiResponse(async () => {
    const { role } = await requireApiAccount();
    return portfolioModerationQueue(role);
  });
}

export function PATCH(request: Request) {
  return accountMutation(request, async () => {
    const { role } = await requireApiAccount();
    return moderatePortfolio(role, moderationInput.parse(await readJson(request)));
  });
}
