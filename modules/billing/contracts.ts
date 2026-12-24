import { z } from "zod";

export const paidPlans = ["starter", "creator", "studio"] as const;
export const topUpCodes = ["small", "medium", "large"] as const;
export const topUps = {
  small: { priceCents: 700, credits: 300 },
  medium: { priceCents: 1700, credits: 800 },
  large: { priceCents: 3900, credits: 2000 },
} as const;

const optionalVoucherCode = z.string().trim().min(3).max(32).optional();

export const checkoutInput = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("subscription"), code: z.enum(paidPlans), voucherCode: optionalVoucherCode }),
  z.strictObject({ kind: z.literal("topup"), code: z.enum(topUpCodes), voucherCode: optionalVoucherCode }),
]);
export const paymentAction = z.strictObject({ action: z.enum(["confirm", "cancel", "refund"]) });
export const changePlanInput = z.strictObject({ code: z.enum(paidPlans) });
export const renewalInput = z.strictObject({ periodEnd: z.iso.datetime() });

export const checkoutStates = ["PENDING", "PAID", "CANCELLED", "REFUNDED"] as const;
