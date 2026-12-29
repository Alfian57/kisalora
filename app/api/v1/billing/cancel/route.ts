import { getDatabase } from "@/db/client";
import { accountSelfServiceMutation } from "@/lib/auth/api";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { changeSubscription } from "@/modules/billing/service";

export function POST(request: Request) {
  return accountSelfServiceMutation(request, async (ownerId) => {
    await enforceDbRateLimit({
      key: `billing:cancel:${ownerId}`,
      max: 10,
      windowSeconds: 300,
    });
    return changeSubscription(getDatabase(), ownerId, null);
  });
}
