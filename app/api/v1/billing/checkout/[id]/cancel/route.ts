import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { cancelProviderCheckout } from "@/modules/billing/service";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (ownerId) => {
    const mode = getPaymentProviderMode();
    if (!paymentAvailable() || (mode !== "test" && mode !== "live")) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
    const id = z.uuid().parse((await params).id);
    await enforceDbRateLimit({
      key: `billing:cancel-intent:${ownerId}`,
      max: 10,
      windowSeconds: 60,
    });
    return cancelProviderCheckout(getDatabase(), ownerId, id);
  });
}
