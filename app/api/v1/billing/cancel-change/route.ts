import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { cancelScheduledPlanChange } from "@/modules/billing/service";

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => {
    await enforceDbRateLimit({
      key: `billing:cancel-change:${ownerId}`,
      max: 10,
      windowSeconds: 60,
    });
    return cancelScheduledPlanChange(getDatabase(), ownerId);
  });
}
