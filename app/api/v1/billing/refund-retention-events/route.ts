import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { recordRetentionEventInput } from "@/modules/billing/refund-contracts";
import { recordRefundRetentionEvent } from "@/modules/billing/refund-requests";

export function POST(request: Request) {
  return accountMutation(
    request,
    async (ownerId) => {
      await enforceDbRateLimit({
        key: `refund-retention:${ownerId}`,
        max: 30,
        windowSeconds: 300,
      });
      const input = recordRetentionEventInput.parse(await readJson(request, 4096));
      return recordRefundRetentionEvent(getDatabase(), ownerId, input);
    },
    201,
  );
}
