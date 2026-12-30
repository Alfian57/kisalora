import { createHash } from "node:crypto";
import DodoPayments from "dodopayments";
import { z } from "zod";
import { ApiError } from "@/lib/api-error";
import { getAuthConfig, getPaymentProviderMode, paymentAvailable } from "@/lib/config";

export type DodoMode = "test" | "live";
const modeSchema = z.enum(["test", "live"]);

export function dodoMode(): DodoMode {
  const mode = modeSchema.parse(getPaymentProviderMode());
  if (!paymentAvailable()) throw new Error("Dodo Payments is unavailable in this deployment mode.");
  return mode;
}

function requiredEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

export function dodoBusinessId(mode: DodoMode): string | null {
  return process.env[`DODO_BUSINESS_ID_${mode.toUpperCase()}`]?.trim() || null;
}

const cachedDodoClients = new Map<string, DodoPayments>();

export function dodoClient(mode = dodoMode(), options?: { requireWebhookKey?: boolean }) {
  const apiKey = requiredEnv(`DODO_PAYMENTS_API_KEY_${mode.toUpperCase()}`);
  const webhookEnv = `DODO_PAYMENTS_WEBHOOK_KEY_${mode.toUpperCase()}`;
  const webhookKey = options?.requireWebhookKey
    ? requiredEnv(webhookEnv)
    : (process.env[webhookEnv]?.trim() || undefined);
  const keyHash = createHash("sha256")
    .update(`${mode}:${apiKey}:${webhookKey ?? ""}`, "utf8")
    .digest("hex");
  const existing = cachedDodoClients.get(keyHash);
  if (existing) return existing;
  const client = new DodoPayments({
    bearerToken: apiKey,
    ...(webhookKey ? { webhookKey } : {}),
    environment: mode === "test" ? "test_mode" : "live_mode",
    maxRetries: 2,
    timeout: 15_000,
  });
  if (cachedDodoClients.size >= 8) {
    const oldest = cachedDodoClients.keys().next().value;
    if (oldest) cachedDodoClients.delete(oldest);
  }
  cachedDodoClients.set(keyHash, client);
  return client;
}

export function productCode(
  kind: "subscription" | "topup",
  code: string,
  mode = dodoMode(),
  interval: "month" | "year" = "month",
) {
  const group = kind === "subscription" ? "SUB" : "TOPUP";
  const intervalSuffix = kind === "subscription" && interval === "year" ? "_ANNUAL" : "";
  return requiredEnv(`DODO_PRODUCT_${group}_${code.toUpperCase()}${intervalSuffix}_${mode.toUpperCase()}`);
}

export function checkoutReturnUrl(locale: "en" | "id", outcome: "complete" | "cancel", intentId?: string) {
  const { url } = getAuthConfig();
  const suffix = intentId ? `&intent=${encodeURIComponent(intentId)}` : "";
  return `${url}/${locale}/studio/billing?checkout=${outcome}${suffix}`;
}

export async function validateDodoProduct(
  client: DodoPayments,
  productId: string,
  kind: "subscription" | "topup",
  expectedPriceCents: number,
  interval: "month" | "year" = "month",
) {
  const product = await client.products.retrieve(productId);
  if (product.product_id !== productId || product.is_recurring !== (kind === "subscription")) {
    throw new Error("Dodo product mapping is invalid.");
  }
  const price = product.price;
  if ("tax_inclusive" in price && price.tax_inclusive === true) {
    throw new Error("Dodo product must use tax-exclusive USD pricing.");
  }
  if ("purchasing_power_parity" in price && price.purchasing_power_parity === true) {
    throw new Error("Dodo product must disable purchasing power parity.");
  }
  const builtInDiscountBps = "discount_bps" in price ? (price.discount_bps ?? 0) : 0;
  const builtInDiscountPct = "discount" in price ? (price.discount ?? 0) : 0;
  if (builtInDiscountBps > 0 || builtInDiscountPct > 0) {
    throw new Error("Dodo product must not configure a built-in product discount.");
  }

  const expectedFrequency = interval === "year" ? "Year" : "Month";
  if (kind === "subscription") {
    if (price.type !== "recurring_price" || price.currency !== "USD" || price.price !== expectedPriceCents
      || price.payment_frequency_interval !== expectedFrequency || price.payment_frequency_count !== 1) {
      throw new Error(`Dodo subscription product does not match the ${interval}ly USD catalog.`);
    }
    if ((price.trial_period_days ?? 0) > 0) {
      throw new Error("Dodo subscription product must not configure a trial period.");
    }
    const priceRecord = price as unknown as Record<string, unknown>;
    if (priceRecord.zero_amount_payment_method_optional === true || priceRecord.trial_payment_method_optional === true) {
      throw new Error("Dodo subscription product must require a payment method even at $0 checkout.");
    }
    if (
      price.subscription_period_interval === expectedFrequency
      && price.subscription_period_count === 1
    ) {
      throw new Error("Dodo subscription product duration expires after a single billing cycle.");
    }
  } else {
    if (price.type !== "one_time_price" || price.currency !== "USD" || price.price !== expectedPriceCents) {
      throw new Error("Dodo top-up product does not match the one-time USD catalog.");
    }
    if (price.pay_what_you_want === true) {
      throw new Error("Dodo top-up product must disable pay-what-you-want pricing.");
    }
  }

  return price;
}

export type LocalVoucherDodoSpec = {
  discountType: "percentage" | "fixed" | "percentage_capped";
  percentBps: number | null;
  fixedAmountCents: number | null;
  maxDiscountCents: number | null;
  minPurchaseCents: number;
  recurringCycles?: number | null;
  startsAt?: Date | null;
  firstPurchaseOnly?: boolean;
  productId?: string;
};

export async function validateDodoDiscount(
  client: DodoPayments,
  discountCode: string,
  localVoucher: LocalVoucherDodoSpec,
  now = new Date(),
): Promise<{ discountId: string; code: string }> {
  const normalizedCode = discountCode.trim().toUpperCase();
  if (!normalizedCode) {
    throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherUnavailableForProvider");
  }
  const discount = await client.discounts.retrieveByCode(normalizedCode);
  if (discount.code.trim().toUpperCase() !== normalizedCode) {
    throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherUnavailableForProvider");
  }
  if (discount.expires_at && new Date(discount.expires_at) <= now) {
    throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherExpired");
  }
  if (discount.starts_at && new Date(discount.starts_at) > now && (!localVoucher.startsAt || new Date(discount.starts_at) > localVoucher.startsAt)) {
    throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherNotStarted");
  }
  if (discount.usage_limit != null && discount.times_used >= discount.usage_limit) {
    throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherUsageExceeded");
  }
  if (discount.customer_eligibility === "specific" || discount.customer_eligibility === "existing") {
    throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherUnavailableForProvider");
  }
  if (discount.customer_eligibility === "first_time" && !localVoucher.firstPurchaseOnly) {
    throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherUnavailableForProvider");
  }
  if (
    localVoucher.productId
    && Array.isArray(discount.restricted_to)
    && discount.restricted_to.length > 0
    && !discount.restricted_to.includes(localVoucher.productId)
  ) {
    throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherNotApplicable");
  }

  const usdOption = discount.currency_options?.find((opt) => opt.currency === "USD")
    ?? discount.currency_options?.find((opt) => opt.is_default);

  if (localVoucher.discountType === "percentage") {
    if (
      discount.type !== "percentage"
      || discount.amount !== localVoucher.percentBps
      || (usdOption?.max_amount_possible != null)
    ) {
      throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherUnavailableForProvider");
    }
  } else if (localVoucher.discountType === "percentage_capped") {
    if (
      discount.type !== "percentage"
      || discount.amount !== localVoucher.percentBps
      || !usdOption
      || usdOption.currency !== "USD"
      || usdOption.max_amount_possible !== localVoucher.maxDiscountCents
    ) {
      throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherUnavailableForProvider");
    }
  } else if (localVoucher.discountType === "fixed") {
    if (
      discount.type !== "flat"
      || !usdOption
      || usdOption.currency !== "USD"
      || usdOption.max_amount_possible !== localVoucher.fixedAmountCents
    ) {
      throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherUnavailableForProvider");
    }
  }

  const remoteMinSubtotal = usdOption?.minimum_subtotal ?? 0;
  if (remoteMinSubtotal !== localVoucher.minPurchaseCents) {
    throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherUnavailableForProvider");
  }
  if (
    localVoucher.recurringCycles !== undefined
    && (discount.subscription_cycles ?? null) !== (localVoucher.recurringCycles ?? null)
  ) {
    throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherUnavailableForProvider");
  }

  return { discountId: discount.discount_id, code: discount.code };
}

export async function syncVoucherToDodoDiscount(
  client: DodoPayments,
  input: {
    existingDiscountId?: string | null;
    code: string;
    name: string;
    discountType: "percentage" | "fixed" | "percentage_capped";
    percentBps: number | null;
    fixedAmountCents: number | null;
    maxDiscountCents: number | null;
    minPurchaseCents: number;
    maxTotalUses: number | null;
    maxUsesPerUser: number | null;
    recurringCycles: number | null;
    firstPurchaseOnly: boolean;
    startsAt: Date | null;
    expiresAt: Date | null;
    restrictedProductIds?: string[];
  },
): Promise<{ discountId: string; code: string }> {
  const dodoType = input.discountType === "fixed" ? "flat" : "percentage";
  const amount = dodoType === "percentage" ? (input.percentBps ?? 100) : (input.fixedAmountCents ?? 100);
  const needsCurrencyOptions =
    dodoType === "flat"
    || input.discountType === "percentage_capped"
    || input.minPurchaseCents > 0;
  const currencyOptions = needsCurrencyOptions
    ? [{
        currency: "USD" as const,
        is_default: true,
        ...(dodoType === "flat"
          ? { max_amount_possible: input.fixedAmountCents ?? 100 }
          : input.discountType === "percentage_capped" && input.maxDiscountCents
            ? { max_amount_possible: input.maxDiscountCents }
            : {}),
        ...(input.minPurchaseCents > 0 ? { minimum_subtotal: input.minPurchaseCents } : {}),
      }]
    : undefined;

  const createPayload = {
    code: input.code.trim().toUpperCase(),
    name: input.name.trim().slice(0, 120),
    type: dodoType,
    amount,
    customer_eligibility: input.firstPurchaseOnly ? ("first_time" as const) : ("any" as const),
    ...(currencyOptions ? { currency_options: currencyOptions } : {}),
    ...(input.maxTotalUses !== null ? { usage_limit: input.maxTotalUses } : {}),
    ...(input.maxUsesPerUser !== null ? { per_customer_usage_limit: input.maxUsesPerUser } : {}),
    ...(input.recurringCycles !== null ? { subscription_cycles: input.recurringCycles } : {}),
    ...(input.startsAt ? { starts_at: input.startsAt.toISOString() } : {}),
    ...(input.expiresAt ? { expires_at: input.expiresAt.toISOString() } : {}),
    ...(input.restrictedProductIds && input.restrictedProductIds.length > 0 ? { restricted_to: input.restrictedProductIds } : {}),
  };

  // On PATCH /discounts/{id}, explicitly send null / [] to clear previously set optional constraints.
  const updatePayload = {
    code: input.code.trim().toUpperCase(),
    name: input.name.trim().slice(0, 120),
    type: dodoType,
    amount,
    customer_eligibility: input.firstPurchaseOnly ? ("first_time" as const) : ("any" as const),
    currency_options: currencyOptions ?? [],
    usage_limit: input.maxTotalUses ?? null,
    per_customer_usage_limit: input.maxUsesPerUser ?? null,
    subscription_cycles: input.recurringCycles ?? null,
    starts_at: input.startsAt ? input.startsAt.toISOString() : null,
    expires_at: input.expiresAt ? input.expiresAt.toISOString() : null,
    restricted_to: input.restrictedProductIds && input.restrictedProductIds.length > 0 ? input.restrictedProductIds : [],
  };

  if (input.existingDiscountId) {
    const updated = await client.discounts.update(
      input.existingDiscountId,
      updatePayload as Parameters<DodoPayments["discounts"]["update"]>[1],
    );
    return { discountId: updated.discount_id, code: updated.code };
  }

  let existingByCode: Awaited<ReturnType<DodoPayments["discounts"]["retrieveByCode"]>> | null = null;
  try {
    existingByCode = await client.discounts.retrieveByCode(createPayload.code);
  } catch (error) {
    const isNotFound = error instanceof DodoPayments.APIError && error.status === 404;
    if (!isNotFound) throw error;
  }

  if (existingByCode) {
    const updated = await client.discounts.update(
      existingByCode.discount_id,
      updatePayload as Parameters<DodoPayments["discounts"]["update"]>[1],
    );
    return { discountId: updated.discount_id, code: updated.code };
  }

  const created = await client.discounts.create(
    createPayload as Parameters<DodoPayments["discounts"]["create"]>[0],
  );
  return { discountId: created.discount_id, code: created.code };
}

export function dodoHostedUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".dodopayments.com") || url.username || url.password || url.port) {
    throw new Error("Unexpected Dodo hosted URL.");
  }
  return url.href;
}

export function mapDodoUpstreamError(
  error: unknown,
  fallbackCode = "CHECKOUT_UNAVAILABLE",
): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof DodoPayments.APIError) {
    if (error.status === 429) {
      return new ApiError(429, "RATE_LIMITED", "errors.rateLimited", 30);
    }
    if (error.status === 404) {
      return new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
    if (error.status === 400 || error.status === 422) {
      return new ApiError(422, fallbackCode, "errors.validation");
    }
  }
  return new ApiError(503, fallbackCode, "errors.unavailable");
}

export async function createDodoSession(input: {
  mode: DodoMode;
  kind: "subscription" | "topup";
  code: string;
  interval?: "month" | "year";
  productId?: string;
  expectedPriceCents: number;
  intentId: string;
  email: string;
  name: string;
  locale: "en" | "id";
  dodoDiscountCode?: string | null;
  dodoDiscountSpec?: LocalVoucherDodoSpec | null;
}) {
  const client = dodoClient(input.mode, { requireWebhookKey: true });
  const interval = input.interval ?? "month";
  const productId = input.productId ?? productCode(input.kind, input.code, input.mode, interval);
  const price = await validateDodoProduct(client, productId, input.kind, input.expectedPriceCents, interval);
  if (input.dodoDiscountCode && input.dodoDiscountSpec) {
    await validateDodoDiscount(client, input.dodoDiscountCode, {
      ...input.dodoDiscountSpec,
      productId,
    });
  }

  const returnUrl = checkoutReturnUrl(input.locale, "complete", input.intentId);
  const request: DodoPayments.CheckoutSessions.CheckoutSessionCreateParams = {
    product_cart: [{ product_id: productId, quantity: 1 }],
    customer: { email: input.email, name: input.name },
    metadata: { kisalora_intent_id: input.intentId },
    return_url: returnUrl,
    cancel_url: checkoutReturnUrl(input.locale, "cancel", input.intentId),
    billing_currency: "USD",
    customization: { force_language: input.locale },
    feature_flags: {
      allow_discount_code: false,
      allow_currency_selection: false,
      require_terms_acceptance: true,
    },
    ...(input.dodoDiscountCode
      ? {
          discount_codes: [input.dodoDiscountCode],
        }
      : {}),
  };
  const session = await client.checkoutSessions.create(request, { idempotencyKey: `kisalora-${input.intentId}` });
  if (!session.checkout_url || !session.session_id) throw new Error("Dodo did not return a hosted checkout URL.");
  return { sessionId: session.session_id, checkoutUrl: dodoHostedUrl(session.checkout_url), productId, price };
}

export function unwrapDodoWebhook(rawBody: string, headers: Headers, mode: DodoMode) {
  const event = dodoClient(mode, { requireWebhookKey: true }).webhooks.unwrap(rawBody, {
    headers: {
      "webhook-id": headers.get("webhook-id") ?? "",
      "webhook-signature": headers.get("webhook-signature") ?? "",
      "webhook-timestamp": headers.get("webhook-timestamp") ?? "",
    },
  });
  const expectedBusinessId = dodoBusinessId(mode);
  if (expectedBusinessId && event.business_id !== expectedBusinessId) {
    throw new Error("Webhook business_id does not match configured Dodo business.");
  }
  return event;
}
