import { describe, expect, it } from "vitest";
import {
  adminRefundDecisionInput,
  classifyDodoRefundError,
  classifyRefundEligibility,
  createRefundRequestInput,
  formatNetworkReferenceLabel,
} from "@/modules/billing/refund-contracts";

describe("refund contracts & pure classifiers", () => {
  const baseDate = new Date("2026-11-01T12:00:00Z");

  it("classifies unused purchases within 14 days as STANDARD_ELIGIBLE", () => {
    const result = classifyRefundEligibility({
      purchasedAt: baseDate,
      now: new Date("2026-11-15T12:00:00Z"),
      creditsTotal: 800,
      creditsUsed: 0,
      priceCents: 1299,
      currency: "USD",
      kind: "subscription",
      code: "starter",
      billingInterval: "month",
    });

    expect(result.tier).toBe("STANDARD_ELIGIBLE");
    expect(result.snapshot).toMatchObject({
      daysSincePurchase: 14,
      withinStandardWindow: true,
      withinProviderWindow: true,
      creditsTotal: 800,
      creditsUsed: 0,
      creditsRemaining: 800,
    });
  });

  it("classifies spent credits, >14d purchases, and $0 purchases as EXCEPTION_REVIEW_ONLY", () => {
    const spent = classifyRefundEligibility({
      purchasedAt: baseDate,
      now: new Date("2026-11-03T12:00:00Z"),
      creditsTotal: 800,
      creditsUsed: 4,
      priceCents: 1299,
      currency: "USD",
      kind: "subscription",
      code: "starter",
      billingInterval: "month",
    });
    expect(spent.tier).toBe("EXCEPTION_REVIEW_ONLY");
    expect(spent.snapshot.creditsRemaining).toBe(796);

    const old = classifyRefundEligibility({
      purchasedAt: baseDate,
      now: new Date("2026-11-16T12:00:00Z"),
      creditsTotal: 800,
      creditsUsed: 0,
      priceCents: 1299,
      currency: "USD",
      kind: "subscription",
      code: "starter",
      billingInterval: "month",
    });
    expect(old.tier).toBe("EXCEPTION_REVIEW_ONLY");
    expect(old.snapshot.withinStandardWindow).toBe(false);
    expect(old.snapshot.withinProviderWindow).toBe(true);

    const beyondProvider = classifyRefundEligibility({
      purchasedAt: baseDate,
      now: new Date("2026-12-03T12:00:00Z"),
      creditsTotal: 500,
      creditsUsed: 0,
      priceCents: 999,
      currency: "USD",
      kind: "topup",
      code: "small",
      billingInterval: null,
    });
    expect(beyondProvider.snapshot.withinProviderWindow).toBe(false);

    const freeVoucher = classifyRefundEligibility({
      purchasedAt: baseDate,
      now: new Date("2026-11-02T12:00:00Z"),
      creditsTotal: 800,
      creditsUsed: 0,
      priceCents: 0,
      currency: "USD",
      kind: "subscription",
      code: "starter",
      billingInterval: "month",
    });
    expect(freeVoucher.tier).toBe("EXCEPTION_REVIEW_ONLY");
  });

  it("formats bank tracking reference labels cleanly per locale", () => {
    expect(formatNetworkReferenceLabel("acquirer_reference_number", "en")).toBe("Acquirer Reference Number (ARN)");
    expect(formatNetworkReferenceLabel("system_trace_audit_number", "id")).toBe("System Trace Audit Number (STAN)");
    expect(formatNetworkReferenceLabel("retrieval_reference_number", "en")).toBe("Retrieval Reference Number (RRN)");
    expect(formatNetworkReferenceLabel("other", "en")).toBe("Bank Reference Number");
    expect(formatNetworkReferenceLabel(null, "id")).toBe("Nomor Referensi Bank");
  });

  it("classifies Dodo Payments refund errors accurately", () => {
    expect(classifyDodoRefundError(new Error("Insufficient wallet balance for refund")).code).toBe("INSUFFICIENT_WALLET_BALANCE");
    expect(classifyDodoRefundError(new Error("refund_window_expired: older than 30 days")).code).toBe("REFUND_WINDOW_EXPIRED");
    expect(classifyDodoRefundError(new Error("Refund already in progress")).code).toBe("REFUND_IN_PROGRESS");
    expect(classifyDodoRefundError(new Error("Payment has an active dispute")).code).toBe("PAYMENT_DISPUTED");
    expect(classifyDodoRefundError(new Error("partial_refund_not_allowed")).code).toBe("PARTIAL_REFUND_NOT_ALLOWED");
    expect(classifyDodoRefundError(new Error("Gateway timeout")).code).toBe("PROVIDER_REFUND_FAILED");
  });

  it("validates refund request and admin decision payloads strictly", () => {
    expect(createRefundRequestInput.safeParse({
      checkoutIntentId: "11111111-1111-4111-8111-111111111111",
      reasonCategory: "ai_quality_mismatch",
      reasonDetails: "Too short",
      acknowledgedImpact: true,
    }).success).toBe(false);

    expect(createRefundRequestInput.safeParse({
      checkoutIntentId: "11111111-1111-4111-8111-111111111111",
      reasonCategory: "ai_quality_mismatch",
      reasonDetails: "The generated character consistency did not match my references.",
      acknowledgedImpact: true,
    }).success).toBe(true);

    expect(adminRefundDecisionInput.safeParse({
      decision: "approve",
      note: "Verified unused purchase.",
      confirm: false,
    }).success).toBe(false);

    expect(adminRefundDecisionInput.safeParse({
      decision: "reject",
      note: "Credits were fully consumed.",
    }).success).toBe(true);
  });
});
