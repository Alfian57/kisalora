import { hasLocale } from "next-intl";
import { getDatabase } from "@/db/client";
import { routing } from "@/i18n/routing";
import { accountMutation } from "@/lib/auth/api";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { readJson } from "@/lib/http";
import { checkoutInput } from "@/modules/billing/contracts";
import { createCheckout, createProviderCheckout } from "@/modules/billing/service";
import { idempotencyKey } from "@/modules/generation/contracts";

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => {
    const requested = request.headers.get("x-kisalora-locale");
    const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;
    const input = checkoutInput.parse(await readJson(request));
    if (!paymentAvailable()) throw new ApiError(503, "CHECKOUT_UNAVAILABLE", "errors.unavailable");
    const mode = getPaymentProviderMode();
    if (mode === "mock") {
      const intent = await createCheckout(
        getDatabase(), ownerId, input, idempotencyKey.parse(request.headers.get("Idempotency-Key")),
      );
      return { ...intent, checkoutUrl: `/${locale}/studio/billing/checkout/${intent.id}` };
    }
    if (mode === "test" || mode === "live") {
      return createProviderCheckout(
        getDatabase(), ownerId, input,
        idempotencyKey.parse(request.headers.get("Idempotency-Key")), locale,
      );
    }
    throw new ApiError(503, "CHECKOUT_UNAVAILABLE", "errors.unavailable");
  }, 201);
}
