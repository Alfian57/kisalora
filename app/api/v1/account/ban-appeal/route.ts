import { requireApiAppealAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getAccountBanContext, submitBanAppeal } from "@/modules/account/moderation";
import { banAppealInput } from "@/modules/account/moderation-contracts";

export function GET() {
  return apiResponse(async () => {
    const account = await requireApiAppealAccount();
    return getAccountBanContext(account.id, true);
  });
}

export function POST(request: Request) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const account = await requireApiAppealAccount();
    const input = banAppealInput.parse(await readJson(request, 8192));
    await enforceRateLimit({ key: `account-appeal:${account.id}`, max: 5, windowSeconds: 3600 });
    return submitBanAppeal(account.id, input);
  }, 201);
}
