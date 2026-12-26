import { z } from "zod";
import { billingIntervals } from "@/db/schema";

export const paidPlans = ["starter", "creator", "studio"] as const;
export const topUpCodes = ["small", "medium", "large"] as const;
export const topUps = {
  small: { priceCents: 900, credits: 300 },
  medium: { priceCents: 2400, credits: 900 },
  large: { priceCents: 5900, credits: 2400 },
} as const;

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
export const paymentAction = z.strictObject({ action: z.enum(["confirm", "cancel", "refund"]) });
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
