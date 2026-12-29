import { hasLocale } from "next-intl";
import { getDatabase } from "@/db/client";
import { routing } from "@/i18n/routing";
import { accountSelfServiceMutation } from "@/lib/auth/api";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { createBillingPortal } from "@/modules/billing/service";

export function POST(request: Request) {
  return accountSelfServiceMutation(request, async (ownerId) => {
    const mode = getPaymentProviderMode();
    if ((mode !== "test" && mode !== "live") || !paymentAvailable()) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
    await enforceDbRateLimit({
      key: `billing:portal:${ownerId}`,
      max: 10,
      windowSeconds: 60,
    });
    const locale = request.headers.get("x-kisalora-locale");
    return createBillingPortal(getDatabase(), ownerId, hasLocale(routing.locales, locale) ? locale : routing.defaultLocale);
  });
}
