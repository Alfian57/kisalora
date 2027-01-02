import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { createRefundRequestInput } from "@/modules/billing/refund-contracts";
import { createUserRefundRequest } from "@/modules/billing/refund-requests";

export function POST(request: Request) {
  return accountMutation(
    request,
    async (ownerId) => {
      await enforceDbRateLimit({
        key: `refund-request:${ownerId}`,
        max: 5,
        windowSeconds: 3600,
      });
      const input = createRefundRequestInput.parse(await readJson(request, 8192));
      return createUserRefundRequest(getDatabase(), ownerId, input);
    },
    201,
  );
}
