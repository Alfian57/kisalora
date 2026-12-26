import { describe, expect, it } from "vitest";
import {
  changePlanInput,
  checkoutInput,
  paymentAction,
  renewalInput,
} from "@/modules/billing/contracts";

const UUID_1 = "11111111-1111-4111-8111-111111111111";

describe("billing/contracts", () => {
  it("accepts valid subscription and top-up checkouts and trims voucher codes", () => {
    expect(
      checkoutInput.parse({ kind: "subscription", code: "creator", voucherCode: "  SAVE10  " }),
    ).toEqual({ kind: "subscription", code: "creator", interval: "month", voucherCode: "SAVE10" });

    expect(checkoutInput.parse({ kind: "topup", code: "large" })).toEqual({
      kind: "topup",
      code: "large",
    });
  });

  it("rejects free tier, mismatched kind/code, bad voucher length, and tampered extra fields", () => {
    expect(checkoutInput.safeParse({ kind: "subscription", code: "explorer" }).success).toBe(false);
    expect(checkoutInput.safeParse({ kind: "subscription", code: "small" }).success).toBe(false);
    expect(checkoutInput.safeParse({ kind: "topup", code: "starter" }).success).toBe(false);
    expect(
      checkoutInput.safeParse({ kind: "subscription", code: "starter", voucherCode: " ab " })
        .success,
    ).toBe(false);
    expect(
      checkoutInput.safeParse({
        kind: "subscription",
        code: "starter",
        voucherCode: "A".repeat(33),
      }).success,
    ).toBe(false);
    expect(
      checkoutInput.safeParse({ kind: "subscription", code: "starter", ownerId: UUID_1 }).success,
    ).toBe(false);
    expect(
      checkoutInput.safeParse({ kind: "topup", code: "small", priceCents: 1, credits: 99999 })
        .success,
    ).toBe(false);
  });

  it("strictly validates paymentAction, changePlanInput, and renewalInput", () => {
    expect(paymentAction.safeParse({ action: "confirm" }).success).toBe(true);
    expect(paymentAction.safeParse({ action: "cancel" }).success).toBe(true);
    expect(paymentAction.safeParse({ action: "refund" }).success).toBe(true);
    expect(paymentAction.safeParse({ action: "" }).success).toBe(false);
    expect(paymentAction.safeParse({ action: "charge" }).success).toBe(false);
    expect(paymentAction.safeParse({ action: "confirm", ownerId: UUID_1 }).success).toBe(false);

    expect(changePlanInput.safeParse({ code: "studio" }).success).toBe(true);
    expect(changePlanInput.safeParse({ code: "explorer" }).success).toBe(false);
    expect(changePlanInput.safeParse({ code: "creator", priceCents: 0 }).success).toBe(false);

    expect(renewalInput.safeParse({ periodEnd: "2026-12-31T23:59:59.000Z" }).success).toBe(true);
    expect(renewalInput.safeParse({ periodEnd: "2026-12-31" }).success).toBe(false);
    expect(renewalInput.safeParse({ periodEnd: "2026-12-31T23:59:59.000Z", ownerId: UUID_1 }).success).toBe(
      false,
    );
  });
});
