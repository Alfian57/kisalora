import DodoPayments from "dodopayments";
import { z } from "zod";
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

export function dodoClient(mode = dodoMode()) {
  return new DodoPayments({
    bearerToken: requiredEnv(`DODO_PAYMENTS_API_KEY_${mode.toUpperCase()}`),
    webhookKey: requiredEnv(`DODO_PAYMENTS_WEBHOOK_KEY_${mode.toUpperCase()}`),
    environment: mode === "test" ? "test_mode" : "live_mode",
    maxRetries: 1,
  });
}

export function productCode(
  kind: "subscription" | "topup",
  code: string,
  mode = dodoMode(),
  interval: "month" | "year" = "month",
) {
  const group = kind === "subscription" ? "SUB" : "TOPUP";
  const intervalSuffix = kind === "subscription" && interval === "year" ? "_YEAR" : "";
  return requiredEnv(`DODO_PRODUCT_${group}_${code.toUpperCase()}${intervalSuffix}_${mode.toUpperCase()}`);
}

export function checkoutReturnUrl(locale: "en" | "id", outcome: "complete" | "cancel") {
  const { url } = getAuthConfig();
  return `${url}/${locale}/studio/billing?checkout=${outcome}`;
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
  const expectedFrequency = interval === "year" ? "Year" : "Month";
  if (kind === "subscription") {
    if (price.type !== "recurring_price" || price.currency !== "USD" || price.price !== expectedPriceCents
      || price.payment_frequency_interval !== expectedFrequency || price.payment_frequency_count !== 1) {
      throw new Error(`Dodo subscription product does not match the ${interval}ly USD catalog.`);
    }
  } else if (price.type !== "one_time_price" || price.currency !== "USD" || price.price !== expectedPriceCents) {
    throw new Error("Dodo top-up product does not match the one-time USD catalog.");
  }

  return price;
}

export function dodoHostedUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".dodopayments.com") || url.username || url.password || url.port) {
    throw new Error("Unexpected Dodo hosted URL.");
  }
  return url.href;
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
}) {
  const client = dodoClient(input.mode);
  const interval = input.interval ?? "month";
  const productId = input.productId ?? productCode(input.kind, input.code, input.mode, interval);
  const price = await validateDodoProduct(client, productId, input.kind, input.expectedPriceCents, interval);

  const returnUrl = checkoutReturnUrl(input.locale, "complete");
  const request: DodoPayments.CheckoutSessions.CheckoutSessionCreateParams = {
    product_cart: [{ product_id: productId, quantity: 1 }],
    customer: { email: input.email, name: input.name },
    metadata: { kisalora_intent_id: input.intentId },
    return_url: returnUrl,
    cancel_url: checkoutReturnUrl(input.locale, "cancel"),
    billing_currency: "USD",
    customization: { force_language: input.locale },
    feature_flags: { allow_discount_code: false, allow_currency_selection: false },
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
  return dodoClient(mode).webhooks.unwrap(rawBody, {
    headers: {
      "webhook-id": headers.get("webhook-id") ?? "",
      "webhook-signature": headers.get("webhook-signature") ?? "",
      "webhook-timestamp": headers.get("webhook-timestamp") ?? "",
    },
  });
}
