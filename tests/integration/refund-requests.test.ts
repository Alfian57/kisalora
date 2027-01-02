import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { auditLogs, checkoutIntents, creditGrants, creditLedger, mockSubscriptions, plans, refundRequests } from "@/db/schema";
import {
  createUserRefundRequest,
  decideAdminRefundRequest,
  evaluateCheckoutRefundEligibility,
  getRefundInsightsReport,
  listAdminRefundRequests,
  recordRefundRetentionEvent,
  syncRefundNetworkReference,
  withdrawUserRefundRequest,
} from "@/modules/billing/refund-requests";
import { adminRefundListQuery } from "@/modules/billing/refund-contracts";
import { syncRefundRequestFromDodoWebhookTx } from "@/modules/billing/refund-webhook-sync";
import { createCheckout, holdRefundedCredits, simulateCheckout } from "@/modules/billing/service";
import { readUsage } from "@/modules/credit/usage";
import { quoteInput } from "@/modules/generation/contracts";
import { createQuote, submitJob } from "@/modules/generation/service";
import { processGeneration } from "@/modules/generation/worker";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const mockRefundsCreate = vi.fn();
const mockRefundsRetrieve = vi.fn();

vi.mock("@/modules/billing/dodo-provider", () => ({
  dodoClient: () => ({
    refunds: {
      create: (...args: unknown[]) => mockRefundsCreate(...args),
      retrieve: (...args: unknown[]) => mockRefundsRetrieve(...args),
    },
  }),
}));

describe("guided refund requests, Dodo API sync, and insights", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
  });

  afterAll(async () => {
    await setup?.close();
  });

  beforeEach(() => {
    mockRefundsCreate.mockReset();
    mockRefundsRetrieve.mockReset();
  });

  async function seedPaidMockIntent(
    ownerId: string,
    input: { kind: "subscription"; code: "starter" | "creator" | "studio" } | { kind: "topup"; code: "small" | "medium" | "large" | "mega" } = { kind: "subscription", code: "starter" },
  ) {
    const { db } = setup;
    const order = await createCheckout(db, ownerId, input, randomUUID());
    return simulateCheckout(db, ownerId, order.id, "confirm");
  }

  async function seedPaidDodoTestIntent(ownerId: string, paymentId: string, priceCents = 1299) {
    const { db } = setup;
    const now = new Date();
    const [starterPlan] = await db.select({ id: plans.id }).from(plans).where(and(eq(plans.code, "starter"), eq(plans.active, true))).limit(1);
    if (!starterPlan) throw new Error("Missing active starter plan fixture");
    const subId = `sub_${paymentId}`;
    const [grant] = await db
      .insert(creditGrants)
      .values({
        ownerUserId: ownerId,
        source: "SUBSCRIPTION",
        sourceEvent: `dodo:test:period:${subId}:${now.toISOString()}`,
        mode: "test",
        providerPaymentId: paymentId,
        totalCredits: 800,
        expiresAt: new Date(now.getTime() + 30 * 86_400_000),
        createdAt: now,
      })
      .returning();
    await db.insert(creditLedger).values({
      ownerUserId: ownerId,
      grantId: grant!.id,
      eventKey: `grant:test:${paymentId}`,
      type: "GRANT",
      availableDelta: 800,
      reservedDelta: 0,
      createdAt: now,
    });
    const [intent] = await db
      .insert(checkoutIntents)
      .values({
        ownerUserId: ownerId,
        key: randomUUID(),
        paymentMode: "test",
        kind: "subscription",
        code: "starter",
        billingInterval: "month",
        planId: starterPlan.id,
        grantId: grant!.id,
        priceCents,
        credits: 800,
        currency: "USD",
        status: "PAID",
        providerPaymentId: paymentId,
        expiresAt: new Date(now.getTime() + 86_400_000),
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    await db
      .insert(mockSubscriptions)
      .values({
        ownerUserId: ownerId,
        planId: starterPlan.id,
        periodStart: now,
        periodEnd: new Date(now.getTime() + 30 * 86_400_000),
        providerSubscriptionId: subId,
        providerStatus: "active",
        paymentMode: "test",
        cancelAtPeriodEnd: false,
      })
      .onConflictDoUpdate({
        target: [mockSubscriptions.ownerUserId, mockSubscriptions.paymentMode],
        set: {
          planId: starterPlan.id,
          periodStart: now,
          periodEnd: new Date(now.getTime() + 30 * 86_400_000),
          providerSubscriptionId: subId,
          providerStatus: "active",
          cancelAtPeriodEnd: false,
          endedAt: null,
        },
      });
    return intent!;
  }

  it("handles user eligibility, retention events, duplicate protection, withdraw, re-submit, and stranger isolation", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const stranger = await fixture(db);

    const paid = await seedPaidMockIntent(account.id, { kind: "subscription", code: "starter" });
    const initialEligibility = await evaluateCheckoutRefundEligibility(db, account.id, paid.id);
    expect(initialEligibility.canRequest).toBe(true);
    expect(initialEligibility.eligibilityTier).toBe("STANDARD_ELIGIBLE");
    expect(initialEligibility.snapshot.creditsUsed).toBe(0);

    await expect(evaluateCheckoutRefundEligibility(db, stranger.account.id, paid.id))
      .rejects.toMatchObject({ status: 404 });

    await recordRefundRetentionEvent(db, account.id, {
      checkoutIntentId: paid.id,
      eventType: "FLOW_OPENED",
    });
    await recordRefundRetentionEvent(db, account.id, {
      checkoutIntentId: paid.id,
      eventType: "REASON_SELECTED",
      reasonCategory: "too_expensive",
    });
    await recordRefundRetentionEvent(db, account.id, {
      checkoutIntentId: paid.id,
      eventType: "ALTERNATIVE_CHOSEN",
      reasonCategory: "too_expensive",
      alternativeAction: "keep_plan",
    });

    const created = await createUserRefundRequest(db, account.id, {
      checkoutIntentId: paid.id,
      reasonCategory: "too_expensive",
      reasonDetails: "I accidentally upgraded this month and need to pause spending right now.",
      acknowledgedImpact: true,
    });
    expect(created.status).toBe("PENDING_REVIEW");
    expect(created.eligibilityTier).toBe("STANDARD_ELIGIBLE");

    // Duplicate active request rejected
    await expect(createUserRefundRequest(db, account.id, {
      checkoutIntentId: paid.id,
      reasonCategory: "other",
      reasonDetails: "Trying to open a second concurrent refund request on the same payment.",
      acknowledgedImpact: true,
    })).rejects.toMatchObject({ status: 409 });

    // Stranger cannot withdraw
    await expect(withdrawUserRefundRequest(db, stranger.account.id, created.id))
      .rejects.toMatchObject({ status: 404 });

    const withdrawn = await withdrawUserRefundRequest(db, account.id, created.id);
    expect(withdrawn.status).toBe("WITHDRAWN");

    // Spend credits -> eligibility downgrades to EXCEPTION_REVIEW_ONLY
    const { quoteId } = await createQuote(db, account.id, quoteInput.parse({
      universeId: project.id,
      modelCode: "image-draft",
      kind: "image",
      parameters: { prompt: "Refund usage test image" },
    }));
    const job = await submitJob(db, account.id, { quoteId, acknowledgedWarningIds: [] }, randomUUID());
    await processGeneration(db, job.jobId);

    const afterSpend = await evaluateCheckoutRefundEligibility(db, account.id, paid.id);
    expect(afterSpend.canRequest).toBe(true);
    expect(afterSpend.eligibilityTier).toBe("EXCEPTION_REVIEW_ONLY");
    expect(afterSpend.snapshot.creditsUsed).toBeGreaterThan(0);

    // Re-submit allowed after WITHDRAWN
    const resubmitted = await createUserRefundRequest(db, account.id, {
      checkoutIntentId: paid.id,
      reasonCategory: "ai_quality_mismatch",
      reasonDetails: "I tried generating an image but the style does not fit my project needs.",
      acknowledgedImpact: true,
    });
    expect(resubmitted.status).toBe("PENDING_REVIEW");
    expect(resubmitted.eligibilityTier).toBe("EXCEPTION_REVIEW_ONLY");
  });

  it("executes admin reject and mock approve atomically with audit logs and credit revocation", async () => {
    const { db } = setup;
    const { account } = await fixture(db);
    const admin = await fixture(db);

    const paid = await seedPaidMockIntent(account.id, { kind: "subscription", code: "starter" });
    const first = await createUserRefundRequest(db, account.id, {
      checkoutIntentId: paid.id,
      reasonCategory: "missing_feature",
      reasonDetails: "I expected a custom feature that is currently not available in Studio.",
      acknowledgedImpact: true,
    });

    const rejected = await decideAdminRefundRequest(db, admin.account.id, first.id, {
      decision: "reject",
      note: "Explained workaround via support ticket.",
    });
    expect(rejected.status).toBe("REJECTED");

    const second = await createUserRefundRequest(db, account.id, {
      checkoutIntentId: paid.id,
      reasonCategory: "wrong_plan_selected",
      reasonDetails: "Requested again after confirming I picked the wrong subscription tier.",
      acknowledgedImpact: true,
    });

    const usageBefore = await readUsage(db, account.id);
    expect(usageBefore.plan).toBe("starter");
    expect(usageBefore.available).toBe(845);

    const approved = await decideAdminRefundRequest(db, admin.account.id, second.id, {
      decision: "approve",
      note: "Approved full simulated refund.",
      confirm: true,
    });
    expect(approved.status).toBe("REFUNDED");
    expect(approved.networkReference).toMatch(/^MOCK-ARN-/);

    const usageAfter = await readUsage(db, account.id);
    expect(usageAfter.plan).toBe("explorer");
    expect(usageAfter.available).toBe(45);

    // Double approve blocked
    await expect(decideAdminRefundRequest(db, admin.account.id, second.id, {
      decision: "approve",
      note: "Trying to approve twice.",
      confirm: true,
    })).rejects.toMatchObject({ status: 409 });

    const logs = await db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(and(eq(auditLogs.entityType, "refund_request"), eq(auditLogs.entityId, second.id)));
    expect(logs.map((l) => l.action)).toContain("billing.refund_request.approved");

    const queue = await listAdminRefundRequests(db, adminRefundListQuery.parse({
      status: "REFUNDED",
      page: 1,
      limit: 20,
    }));
    expect(queue.items.some((i) => i.id === second.id)).toBe(true);
  });

  it("handles Dodo test-mode immediate success, pending->webhook->ARN retrieve, and failure retry flows", async () => {
    const { db } = setup;
    const { account } = await fixture(db);
    const admin = await fixture(db);

    vi.stubEnv("PAYMENT_PROVIDER_MODE", "test");
    try {
      // Case 1: Immediate Dodo succeeded + ARN
    const intent1 = await seedPaidDodoTestIntent(account.id, `pay_ok_${randomUUID().slice(0, 8)}`);
    const req1 = await createUserRefundRequest(db, account.id, {
      checkoutIntentId: intent1.id,
      reasonCategory: "duplicate_or_billing_error",
      reasonDetails: "I noticed a duplicate charge on my card statement for this purchase.",
      acknowledgedImpact: true,
    });
    mockRefundsCreate.mockResolvedValueOnce({
      refund_id: "rfd_immediate_1",
      status: "succeeded",
      amount: 1299,
      is_partial: false,
      network_reference: "74512345678901234567890",
      network_reference_type: "acquirer_reference_number",
      network_reference_updated_at: "2026-12-01T10:00:00Z",
    });
    const res1 = await decideAdminRefundRequest(db, admin.account.id, req1.id, {
      decision: "approve",
      note: "Verified duplicate payment in Dodo.",
      confirm: true,
    });
    expect(res1.status).toBe("REFUNDED");
    expect(res1.dodoRefundId).toBe("rfd_immediate_1");
    expect(res1.networkReference).toBe("74512345678901234567890");
    expect(res1.networkReferenceType).toBe("acquirer_reference_number");

    // Case 2: Wallet insufficient -> FAILED (retryable), then pending -> webhook succeeded -> ARN sync
    const pay2 = `pay_retry_${randomUUID().slice(0, 8)}`;
    const intent2 = await seedPaidDodoTestIntent(account.id, pay2);
    const req2 = await createUserRefundRequest(db, account.id, {
      checkoutIntentId: intent2.id,
      reasonCategory: "technical_issue",
      reasonDetails: "Jobs failed repeatedly so I requested a refund after contacting support.",
      acknowledgedImpact: true,
    });
    mockRefundsCreate.mockRejectedValueOnce(new Error("Insufficient wallet balance for refund"));
    await expect(decideAdminRefundRequest(db, admin.account.id, req2.id, {
      decision: "approve",
      note: "Issuing refund for technical failure.",
      confirm: true,
    })).rejects.toMatchObject({ code: "INSUFFICIENT_WALLET_BALANCE" });

    const [failedRow] = await db.select().from(refundRequests).where(eq(refundRequests.id, req2.id));
    expect(failedRow?.status).toBe("FAILED");
    expect(failedRow?.providerFailureCode).toBe("INSUFFICIENT_WALLET_BALANCE");

    // Retry -> Dodo returns pending
    mockRefundsCreate.mockResolvedValueOnce({
      refund_id: "rfd_pending_2",
      status: "pending",
      amount: 1299,
      is_partial: false,
      network_reference: null,
      network_reference_type: null,
      network_reference_updated_at: null,
    });
    const pending = await decideAdminRefundRequest(db, admin.account.id, req2.id, {
      decision: "approve",
      note: "Retrying after topping up Dodo wallet.",
      confirm: true,
    });
    expect(pending.status).toBe("APPROVED_PROCESSING");

    // Webhook arrives: refund.succeeded (without ARN yet)
    await db.transaction(async (tx) => {
      await holdRefundedCredits(tx, pay2, "test", new Date());
      await syncRefundRequestFromDodoWebhookTx(
        tx,
        "test",
        {
          refund_id: "rfd_pending_2",
          payment_id: pay2,
          amount: 1299,
          metadata: { kisalora_refund_request_id: req2.id },
        },
        "succeeded",
        new Date(),
      );
    });

    // Later manual sync fetches ARN via refunds.retrieve
    mockRefundsRetrieve.mockResolvedValueOnce({
      refund_id: "rfd_pending_2",
      status: "succeeded",
      amount: 1299,
      network_reference: "STAN-99887766",
      network_reference_type: "system_trace_audit_number",
      network_reference_updated_at: "2026-12-03T08:00:00Z",
    });
    const synced = await syncRefundNetworkReference(db, { userId: account.id, role: "user" }, req2.id);
    expect(synced.status).toBe("REFUNDED");
    expect(synced.networkReference).toBe("STAN-99887766");
    expect(synced.networkReferenceType).toBe("system_trace_audit_number");

    // Case 3: refund.failed webhook marks FAILED without changing REFUNDED rows
    const pay3 = `pay_fail_${randomUUID().slice(0, 8)}`;
    const intent3 = await seedPaidDodoTestIntent(account.id, pay3);
    const req3 = await createUserRefundRequest(db, account.id, {
      checkoutIntentId: intent3.id,
      reasonCategory: "other",
      reasonDetails: "Testing asynchronous refund failure webhook handling safely.",
      acknowledgedImpact: true,
    });
    await db.transaction(async (tx) => {
      await syncRefundRequestFromDodoWebhookTx(
        tx,
        "test",
        {
          refund_id: "rfd_fail_3",
          payment_id: pay3,
          reason: "Issuer bank declined reversal",
          metadata: { kisalora_refund_request_id: req3.id },
        },
        "failed",
        new Date(),
      );
    });
    const [req3After] = await db.select().from(refundRequests).where(eq(refundRequests.id, req3.id));
    expect(req3After?.status).toBe("FAILED");
    expect(req3After?.providerFailureMessage).toContain("Issuer bank declined reversal");
    } finally {
      vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");
    }
  });

  it("computes refund insights funnel, reason breakdown, alternatives, and recent feedback", async () => {
    const { db } = setup;
    const report = await getRefundInsightsReport(db, "30d");
    expect(report.funnel.flowsOpened).toBeGreaterThanOrEqual(1);
    expect(report.funnel.reasonsSelected).toBeGreaterThanOrEqual(1);
    expect(report.funnel.alternativesChosen).toBeGreaterThanOrEqual(1);
    expect(report.funnel.saveRatePct).toBeGreaterThanOrEqual(0);
    expect(report.funnel.requestsSubmitted).toBeGreaterThanOrEqual(1);
    expect(report.byReason.length).toBe(8);
    expect(report.byAlternative.length).toBe(4);
    expect(report.recentFeedback.length).toBeGreaterThanOrEqual(1);
  });
});
