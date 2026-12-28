import { z } from "zod";
import { billingIntervals } from "@/db/schema";

export const paidPlans = ["starter", "creator", "studio"] as const;
export const topUpCodes = ["small", "medium", "large", "mega"] as const;
export type TopUpCode = (typeof topUpCodes)[number];

export const topUps: Record<TopUpCode, { name: string; priceCents: number; credits: number }> = {
  small: { name: "Starter Boost", priceCents: 999, credits: 300 },
  medium: { name: "Creator Boost", priceCents: 2799, credits: 1000 },
  large: { name: "Studio Boost", priceCents: 5999, credits: 2500 },
  mega: { name: "Production Mega", priceCents: 12999, credits: 6000 },
};

const optionalVoucherCode = z.string().trim().min(3).max(32).optional();
export const billingIntervalSchema = z.enum(billingIntervals).default("month");

export const checkoutInput = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("subscription"),
    code: z.enum(paidPlans),
    interval: billingIntervalSchema.optional(),
    voucherCode: optionalVoucherCode,
  }),
  z.strictObject({
    kind: z.literal("topup"),
    code: z.enum(topUpCodes),
    voucherCode: optionalVoucherCode,
  }),
]);
export const paymentAction = z.strictObject({
  action: z.enum(["confirm", "cancel", "refund"]),
  paymentMethodConfirmed: z.boolean().optional(),
});
export const changePlanInput = z.strictObject({
  code: z.enum(paidPlans),
  interval: billingIntervalSchema.optional(),
});
export const renewalInput = z.strictObject({ periodEnd: z.iso.datetime() });

export const checkoutStates = ["PENDING", "PAID", "CANCELLED", "REFUNDED"] as const;

export const billingReviewReasonCodes = [
  "AMOUNT_MISMATCH",
  "SUBSCRIPTION_CONFLICT",
  "REFUND_SPENT_CREDITS",
  "PARTIAL_REFUND",
  "DISPUTE_OPENED",
  "DISPUTE_LOST",
  "DISPUTE_ACCEPTED",
  "DISPUTE_EXPIRED",
  "UNDER_REVIEW_PAYMENT",
  "RECONCILIATION_DRIFT",
] as const;
export type BillingReviewReasonCode = (typeof billingReviewReasonCodes)[number];
