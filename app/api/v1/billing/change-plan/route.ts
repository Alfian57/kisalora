import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { changePlanInput } from "@/modules/billing/contracts";
import { changeSubscription } from "@/modules/billing/service";

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => {
    await enforceDbRateLimit({
      key: `billing:change-plan:${ownerId}`,
      max: 10,
      windowSeconds: 300,
    });
    const parsed = changePlanInput.parse(await readJson(request));
    return changeSubscription(getDatabase(), ownerId, parsed.code, new Date(), parsed.interval);
  });
}
