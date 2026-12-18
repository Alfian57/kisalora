import { hasLocale } from "next-intl";
import { getDatabase } from "@/db/client";
import { routing } from "@/i18n/routing";
import { accountMutation } from "@/lib/auth/api";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { createBillingPortal } from "@/modules/billing/service";

export function POST(request: Request) {
  return accountMutation(request, (ownerId) => {
    const mode = getPaymentProviderMode();
    if ((mode !== "test" && mode !== "live") || !paymentAvailable()) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
    const locale = request.headers.get("x-kisalora-locale");
    return createBillingPortal(getDatabase(), ownerId, hasLocale(routing.locales, locale) ? locale : routing.defaultLocale);
  });
}
