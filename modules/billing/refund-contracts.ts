import { z } from "zod";

export const STANDARD_REFUND_WINDOW_DAYS = 14;
export const PROVIDER_REFUND_WINDOW_DAYS = 30;

export const refundRequestStatuses = [
  "PENDING_REVIEW",
  "APPROVED_PROCESSING",
  "REFUNDED",
  "REJECTED",
  "FAILED",
  "WITHDRAWN",
] as const;
export type RefundRequestStatus = (typeof refundRequestStatuses)[number];

export const activeRefundRequestStatuses = [
  "PENDING_REVIEW",
  "APPROVED_PROCESSING",
  "REFUNDED",
] as const;

export const refundReasonCategories = [
  "ai_quality_mismatch",
  "studio_too_complex",
  "wrong_plan_selected",
  "too_expensive",
  "missing_feature",
  "duplicate_or_billing_error",
  "technical_issue",
  "other",
] as const;
export type RefundReasonCategory = (typeof refundReasonCategories)[number];

export const refundEligibilityTiers = [
  "STANDARD_ELIGIBLE",
  "EXCEPTION_REVIEW_ONLY",
] as const;
export type RefundEligibilityTier = (typeof refundEligibilityTiers)[number];

export const refundRetentionEventTypes = [
  "FLOW_OPENED",
  "REASON_SELECTED",
  "ALTERNATIVE_CHOSEN",
  "REQUEST_SUBMITTED",
] as const;
export type RefundRetentionEventType = (typeof refundRetentionEventTypes)[number];

export const refundAlternativeActions = [
  "cancel_auto_renew",
  "open_support_ticket",
  "keep_plan",
  "view_guide",
] as const;
export type RefundAlternativeAction = (typeof refundAlternativeActions)[number];

export const refundNetworkReferenceTypes = [
  "acquirer_reference_number",
  "system_trace_audit_number",
  "retrieval_reference_number",
  "other",
] as const;
export type RefundNetworkReferenceType = (typeof refundNetworkReferenceTypes)[number];

export type RefundEligibilitySnapshot = {
  daysSincePurchase: number;
  standardWindowDays: number;
  providerWindowDays: number;
  withinStandardWindow: boolean;
  withinProviderWindow: boolean;
  creditsTotal: number;
  creditsUsed: number;
  creditsRemaining: number;
  priceCents: number;
  currency: string;
  kind: "subscription" | "topup";
  code: string;
  billingInterval: "month" | "year" | null;
};

export const createRefundRequestInput = z.strictObject({
  checkoutIntentId: z.uuid(),
  reasonCategory: z.enum(refundReasonCategories),
  reasonDetails: z.string().trim().min(20).max(1000),
  acknowledgedImpact: z.literal(true),
});
export type CreateRefundRequestInput = z.infer<typeof createRefundRequestInput>;

export const recordRetentionEventInput = z.strictObject({
  checkoutIntentId: z.uuid(),
  eventType: z.enum(["FLOW_OPENED", "REASON_SELECTED", "ALTERNATIVE_CHOSEN"]),
  reasonCategory: z.enum(refundReasonCategories).optional(),
  alternativeAction: z.enum(refundAlternativeActions).optional(),
});
export type RecordRetentionEventInput = z.infer<typeof recordRetentionEventInput>;

export const adminRefundDecisionInput = z.discriminatedUnion("decision", [
  z.strictObject({
    decision: z.literal("approve"),
    note: z.string().trim().min(8).max(500),
    confirm: z.literal(true),
  }),
  z.strictObject({
    decision: z.literal("reject"),
    note: z.string().trim().min(8).max(500),
  }),
]);
export type AdminRefundDecisionInput = z.infer<typeof adminRefundDecisionInput>;

export const adminRefundListQuery = z.object({
  status: z.enum(["all", ...refundRequestStatuses]).default("PENDING_REVIEW"),
  reason: z.enum(["all", ...refundReasonCategories]).default("all"),
  eligibility: z.enum(["all", ...refundEligibilityTiers]).default("all"),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AdminRefundListQuery = z.infer<typeof adminRefundListQuery>;

export type RefundRequestSummaryDTO = {
  id: string;
  checkoutIntentId: string;
  paymentMode: "mock" | "test" | "live";
  providerPaymentId: string | null;
  status: RefundRequestStatus;
  reasonCategory: RefundReasonCategory;
  reasonDetails: string;
  eligibilityTier: RefundEligibilityTier;
  eligibilitySnapshot: RefundEligibilitySnapshot;
  dodoRefundId: string | null;
  refundedAmountCents: number | null;
  refundFeeCents: number | null;
  currency: string;
  networkReference: string | null;
  networkReferenceType: RefundNetworkReferenceType | null;
  networkReferenceUpdatedAt: string | null;
  providerFailureCode: string | null;
  providerFailureMessage: string | null;
  adminDecisionNote: string | null;
  reviewedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CheckoutRefundEligibilityDTO = {
  intentId: string;
  intentStatus: string;
  paymentMode: "mock" | "test" | "live";
  canRequest: boolean;
  blockedReason: "NOT_PAID" | "ZERO_AMOUNT" | "ACTIVE_REQUEST_EXISTS" | null;
  eligibilityTier: RefundEligibilityTier;
  snapshot: RefundEligibilitySnapshot;
  hasActiveAutoRenew: boolean;
  latestRequest: RefundRequestSummaryDTO | null;
};

export type AdminRefundRequestItem = RefundRequestSummaryDTO & {
  ownerUserId: string;
  ownerEmail: string;
  ownerName: string;
};

export type RefundInsightsReport = {
  range: "7d" | "30d" | "90d" | "365d" | "all";
  paymentMode: "mock" | "test" | "live";
  generatedAt: string;
  funnel: {
    flowsOpened: number;
    reasonsSelected: number;
    alternativesChosen: number;
    saveRatePct: number;
    requestsSubmitted: number;
    standardEligibleCount: number;
    exceptionCount: number;
    approvedCount: number;
    pendingCount: number;
    rejectedCount: number;
    failedCount: number;
    withdrawnCount: number;
    totalRefundedCents: number;
  };
  byReason: Array<{
    category: RefundReasonCategory;
    requests: number;
    approved: number;
    rejected: number;
    pending: number;
    retentionMentions: number;
    refundedCents: number;
    sharePct: number;
  }>;
  byAlternative: Array<{
    action: RefundAlternativeAction;
    count: number;
    sharePct: number;
  }>;
  recentFeedback: Array<{
    id: string;
    createdAt: string;
    userEmail: string;
    reasonCategory: RefundReasonCategory;
    reasonDetails: string;
    status: RefundRequestStatus;
    eligibilityTier: RefundEligibilityTier;
    productCode: string;
    kind: "subscription" | "topup";
    priceCents: number;
    refundedAmountCents: number | null;
    networkReference: string | null;
  }>;
};

export function classifyRefundEligibility(params: {
  purchasedAt: Date;
  now: Date;
  creditsTotal: number;
  creditsUsed: number;
  priceCents: number;
  currency: string;
  kind: "subscription" | "topup";
  code: string;
  billingInterval: "month" | "year" | null;
}): { tier: RefundEligibilityTier; snapshot: RefundEligibilitySnapshot } {
  const elapsedMs = Math.max(0, params.now.getTime() - params.purchasedAt.getTime());
  const daysSincePurchase = Math.floor(elapsedMs / 86_400_000);
  const creditsTotal = Math.max(0, Math.round(params.creditsTotal));
  const creditsUsed = Math.max(0, Math.round(params.creditsUsed));
  const creditsRemaining = Math.max(0, creditsTotal - creditsUsed);
  const withinStandardWindow = daysSincePurchase <= STANDARD_REFUND_WINDOW_DAYS;
  const withinProviderWindow = daysSincePurchase <= PROVIDER_REFUND_WINDOW_DAYS;

  const isStandardEligible = withinStandardWindow && creditsUsed === 0 && params.priceCents > 0;
  return {
    tier: isStandardEligible ? "STANDARD_ELIGIBLE" : "EXCEPTION_REVIEW_ONLY",
    snapshot: {
      daysSincePurchase,
      standardWindowDays: STANDARD_REFUND_WINDOW_DAYS,
      providerWindowDays: PROVIDER_REFUND_WINDOW_DAYS,
      withinStandardWindow,
      withinProviderWindow,
      creditsTotal,
      creditsUsed,
      creditsRemaining,
      priceCents: params.priceCents,
      currency: params.currency,
      kind: params.kind,
      code: params.code,
      billingInterval: params.billingInterval,
    },
  };
}

export function formatNetworkReferenceLabel(
  type: RefundNetworkReferenceType | null | undefined,
  locale: "en" | "id",
): string {
  switch (type) {
    case "acquirer_reference_number":
      return "Acquirer Reference Number (ARN)";
    case "system_trace_audit_number":
      return "System Trace Audit Number (STAN)";
    case "retrieval_reference_number":
      return "Retrieval Reference Number (RRN)";
    default:
      return locale === "id" ? "Nomor Referensi Bank" : "Bank Reference Number";
  }
}

export function classifyDodoRefundError(error: unknown): { code: string; message: string } {
  const raw = error instanceof Error
    ? `${error.name} ${error.message}`
    : typeof error === "string"
      ? error
      : "Unknown refund provider error";
  const normalized = raw.toLowerCase();

  if (normalized.includes("insufficient") && (normalized.includes("balance") || normalized.includes("wallet"))) {
    return {
      code: "INSUFFICIENT_WALLET_BALANCE",
      message: "Dodo Payments wallet balance is insufficient to cover this refund. Add balance or contact support@dodopayments.com.",
    };
  }
  if (normalized.includes("refund_window_expired") || normalized.includes("window expired") || normalized.includes("30 days")) {
    return {
      code: "REFUND_WINDOW_EXPIRED",
      message: "The 30-day Dodo Payments refund processing window has expired. Contact support@dodopayments.com with the payment ID.",
    };
  }
  if (normalized.includes("in progress") || normalized.includes("pending") || normalized.includes("already")) {
    return {
      code: "REFUND_IN_PROGRESS",
      message: "Another refund is already pending or in review for this payment at Dodo Payments.",
    };
  }
  if (normalized.includes("dispute") || normalized.includes("chargeback")) {
    return {
      code: "PAYMENT_DISPUTED",
      message: "This payment has an active or resolved dispute/chargeback and cannot be refunded via API.",
    };
  }
  if (normalized.includes("partial_refund_not_allowed")) {
    return {
      code: "PARTIAL_REFUND_NOT_ALLOWED",
      message: "Partial refund is not yet allowed by the payment processor for this cross-currency payment.",
    };
  }
  return {
    code: "PROVIDER_REFUND_FAILED",
    message: raw.replace(/\s+/g, " ").trim().slice(0, 480) || "Dodo Payments rejected the refund request.",
  };
}
