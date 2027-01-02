import type DodoPayments from "dodopayments";
import { and, asc, desc, eq, gte, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import {
  appSettings, billingReviews, checkoutIntents, creditGrants, mockSubscriptions,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import type { BillingReviewReasonCode } from "./contracts";
import { dodoClient, dodoMode, mapDodoUpstreamError, type DodoMode } from "./dodo-provider";
import {
  applyDodoSubscriptionEventTx,
  fulfillVerifiedDodoPaymentTx,
  holdRefundedCredits,
  publicIntent,
  ReconciliationMismatchError,
  resolveDodoPaymentProduct,
} from "./service";
import { settleVoucherRedemption } from "./vouchers";
import { reconcilePendingRefundReferences } from "./refund-requests";

export const DODO_RECONCILIATION_SETTING_KEY = "dodo_reconciliation_status";

export type DodoReconciliationSummary = {
  lastRunAt: string;
  mode: DodoMode;
  checkedIntents: number;
  fulfilledIntents: number;
  cancelledIntents: number;
  checkedSubscriptions: number;
  syncedRenewals: number;
  syncedRefunds: number;
  syncedSubscriptions: number;
  errors: number;
};

function disputeReasonCode(status: string | null | undefined): BillingReviewReasonCode | null {
  if (status === "dispute_opened") return "DISPUTE_OPENED";
  if (status === "dispute_lost") return "DISPUTE_LOST";
  if (status === "dispute_accepted") return "DISPUTE_ACCEPTED";
  if (status === "dispute_expired") return "DISPUTE_EXPIRED";
  return null;
}

function optionalDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

/**
 * Reconciles a single Dodo checkout intent owned by `ownerId` against Dodo Payments API.
 * Safe to invoke concurrently with incoming webhooks: both share advisory locking and
 * `fulfillVerifiedDodoPaymentTx` idempotency constraints.
 */
export async function reconcileCheckoutIntent(
  db: Database,
  ownerId: string,
  intentId: string,
  now = new Date(),
): Promise<{
  intent: ReturnType<typeof publicIntent>;
  reconciled: boolean;
  remoteStatus: string | null;
}> {
  const mode = dodoMode();
  const [intent] = await db.select().from(checkoutIntents).where(and(
    eq(checkoutIntents.id, intentId),
    eq(checkoutIntents.ownerUserId, ownerId),
    eq(checkoutIntents.paymentMode, mode),
  )).limit(1);
  if (!intent) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  if (intent.status !== "PENDING" || !intent.providerSessionId) {
    return { intent: publicIntent(intent), reconciled: false, remoteStatus: null };
  }

  const client = dodoClient(mode);
  let sessionStatus: DodoPayments.CheckoutSessions.CheckoutSessionStatus;
  try {
    sessionStatus = await client.checkoutSessions.retrieve(intent.providerSessionId);
  } catch (error) {
    throw mapDodoUpstreamError(error, "CHECKOUT_UNAVAILABLE");
  }

  const remoteStatus = sessionStatus.payment_status ?? null;
  if (remoteStatus === "succeeded" && sessionStatus.payment_id) {
    let payment: DodoPayments.Payments.Payment;
    try {
      payment = await client.payments.retrieve(sessionStatus.payment_id);
    } catch (error) {
      throw mapDodoUpstreamError(error, "PAYMENT_RECONCILIATION_REQUIRED");
    }
    const resolved = await resolveDodoPaymentProduct(payment, mode);
    if (resolved.kind === "fulfill") {
      try {
        await db.transaction(async (tx) => {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`dodo:${mode}:pay:${payment.payment_id}`}), 5840302)`);
          await fulfillVerifiedDodoPaymentTx(
            tx,
            mode,
            payment,
            resolved,
            optionalDate(payment.updated_at ?? payment.created_at),
            now,
          );
        });
      } catch (error) {
        if (error instanceof ReconciliationMismatchError) {
          await db.insert(billingReviews).values({
            ownerUserId: error.review.ownerUserId,
            intentId: error.review.intentId,
            providerPaymentId: error.review.providerPaymentId,
            paymentMode: mode,
            reasonCode: error.review.reasonCode,
          }).onConflictDoNothing().catch(() => undefined);
        }
        throw error;
      }
      const [fresh] = await db.select().from(checkoutIntents).where(eq(checkoutIntents.id, intent.id)).limit(1);
      return { intent: publicIntent(fresh ?? intent), reconciled: true, remoteStatus: "succeeded" };
    }
  }

  const shouldCancel =
    remoteStatus === "cancelled"
    || (intent.expiresAt <= now && remoteStatus !== "processing" && remoteStatus !== "succeeded");
  if (shouldCancel) {
    const updated = await db.transaction(async (tx) => {
      await lockVerifiedOwner(tx, ownerId);
      const [current] = await tx.select().from(checkoutIntents).where(and(
        eq(checkoutIntents.id, intent.id),
        eq(checkoutIntents.ownerUserId, ownerId),
        eq(checkoutIntents.paymentMode, mode),
      )).for("update");
      if (!current || current.status !== "PENDING") return current ?? intent;
      const [cancelled] = await tx.update(checkoutIntents).set({
        status: "CANCELLED",
        updatedAt: now,
      }).where(eq(checkoutIntents.id, current.id)).returning();
      await settleVoucherRedemption(tx, current.id, "RELEASED");
      return cancelled ?? current;
    });
    return { intent: publicIntent(updated), reconciled: updated.status === "CANCELLED", remoteStatus: remoteStatus ?? "expired" };
  }

  return { intent: publicIntent(intent), reconciled: false, remoteStatus: remoteStatus ?? "pending" };
}

/**
 * Periodic & admin-triggered Dodo Payments reconciliation.
 * Reconciles stuck PENDING checkout intents, missed subscription renewals, missed refunds/disputes,
 * and remote subscription lifecycle states against the authoritative Dodo API.
 */
export async function reconcileDodoBilling(
  db: Database,
  options?: { actorUserId?: string; now?: Date; limit?: number; minIntentAgeMs?: number },
): Promise<DodoReconciliationSummary | null> {
  if (!paymentAvailable()) return null;
  const rawMode = getPaymentProviderMode();
  if (rawMode !== "test" && rawMode !== "live") return null;
  const mode: DodoMode = rawMode;
  const now = options?.now ?? new Date();
  const limit = Math.max(1, Math.min(options?.limit ?? 25, 100));
  const minIntentAgeMs = options?.minIntentAgeMs ?? 60_000;

  const summary: DodoReconciliationSummary = {
    lastRunAt: now.toISOString(),
    mode,
    checkedIntents: 0,
    fulfilledIntents: 0,
    cancelledIntents: 0,
    checkedSubscriptions: 0,
    syncedRenewals: 0,
    syncedRefunds: 0,
    syncedSubscriptions: 0,
    errors: 0,
  };

  const client = dodoClient(mode);

  // 1. Reconcile stale PENDING checkout intents
  const cutoff = new Date(now.getTime() - minIntentAgeMs);
  const pendingIntents = await db
    .select({ id: checkoutIntents.id, ownerUserId: checkoutIntents.ownerUserId })
    .from(checkoutIntents)
    .where(and(
      eq(checkoutIntents.paymentMode, mode),
      eq(checkoutIntents.status, "PENDING"),
      isNotNull(checkoutIntents.providerSessionId),
      lte(checkoutIntents.createdAt, cutoff),
    ))
    .orderBy(asc(checkoutIntents.createdAt))
    .limit(limit);

  for (const row of pendingIntents) {
    summary.checkedIntents += 1;
    try {
      const res = await reconcileCheckoutIntent(db, row.ownerUserId, row.id, now);
      if (res.reconciled && res.intent.status === "PAID") summary.fulfilledIntents += 1;
      else if (res.reconciled && res.intent.status === "CANCELLED") summary.cancelledIntents += 1;
    } catch {
      summary.errors += 1;
    }
  }

  // 2. Reconcile active / recoverable / recent Dodo subscriptions
  const recentCutoff = new Date(now.getTime() - 7 * 86_400_000);
  const subscriptions = await db
    .select({
      ownerUserId: mockSubscriptions.ownerUserId,
      providerSubscriptionId: mockSubscriptions.providerSubscriptionId,
      providerStatus: mockSubscriptions.providerStatus,
    })
    .from(mockSubscriptions)
    .where(and(
      eq(mockSubscriptions.paymentMode, mode),
      isNotNull(mockSubscriptions.providerSubscriptionId),
      or(
        isNull(mockSubscriptions.endedAt),
        sql`${mockSubscriptions.providerStatus} IN ('past_due', 'on_hold', 'paused')`,
        sql`${mockSubscriptions.updatedAt} >= ${recentCutoff.toISOString()}::timestamptz`,
      ),
    ))
    .orderBy(asc(mockSubscriptions.updatedAt))
    .limit(limit);

  for (const sub of subscriptions) {
    const subscriptionId = sub.providerSubscriptionId;
    if (!subscriptionId) continue;
    summary.checkedSubscriptions += 1;
    try {
      const [remoteSub, paymentsPage] = await Promise.all([
        client.subscriptions.retrieve(subscriptionId),
        client.payments.list({ subscription_id: subscriptionId, page_size: 10 }),
      ]);

      // 2a. Check missed succeeded renewals & missed refunds/disputes
      for (const item of paymentsPage.items) {
        if (item.status === "succeeded") {
          const [existingGrant] = await db
            .select({ id: creditGrants.id, revokedAt: creditGrants.revokedAt })
            .from(creditGrants)
            .where(and(eq(creditGrants.mode, mode), eq(creditGrants.providerPaymentId, item.payment_id)))
            .limit(1);

          if (!existingGrant) {
            try {
              const fullPayment = await client.payments.retrieve(item.payment_id);
              const resolved = await resolveDodoPaymentProduct(fullPayment, mode, remoteSub);
              if (resolved.kind === "fulfill") {
                const outcome = await db.transaction(async (tx) => {
                  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`dodo:${mode}:pay:${item.payment_id}`}), 5840302)`);
                  return fulfillVerifiedDodoPaymentTx(
                    tx,
                    mode,
                    fullPayment,
                    resolved,
                    optionalDate(fullPayment.updated_at ?? fullPayment.created_at),
                    now,
                  );
                });
                if (!outcome.duplicate) summary.syncedRenewals += 1;
              }
            } catch (error) {
              if (error instanceof ReconciliationMismatchError) {
                await db.insert(billingReviews).values({
                  ownerUserId: error.review.ownerUserId,
                  intentId: error.review.intentId,
                  providerPaymentId: error.review.providerPaymentId,
                  paymentMode: mode,
                  reasonCode: error.review.reasonCode,
                }).onConflictDoNothing().catch(() => undefined);
              }
              summary.errors += 1;
            }
          }

          // Reconcile missed refunds or lost/open disputes on already-credited payments
          const hasRefund = item.refund_status === "full" || item.refund_status === "partial";
          const disputeReason = disputeReasonCode(item.dispute_status);
          if (hasRefund || disputeReason) {
            const [grantAfter] = await db
              .select({ id: creditGrants.id, revokedAt: creditGrants.revokedAt })
              .from(creditGrants)
              .where(and(eq(creditGrants.mode, mode), eq(creditGrants.providerPaymentId, item.payment_id)))
              .limit(1);
            if (grantAfter && !grantAfter.revokedAt) {
              await db.transaction(async (tx) => {
                await holdRefundedCredits(tx, item.payment_id, mode, now, {
                  isPartial: item.refund_status === "partial",
                  reasonCode: disputeReason ?? (item.refund_status === "partial" ? "PARTIAL_REFUND" : "REFUND_SPENT_CREDITS"),
                });
              });
              summary.syncedRefunds += 1;
            }
          }
        }
      }

      // 2b. Sync subscription status, scheduled change, and cancellation flags
      await db.transaction(async (tx) => {
        const eventType =
          remoteSub.status === "cancelled"
            ? "subscription.cancelled"
            : remoteSub.status === "expired"
              ? "subscription.expired"
              : remoteSub.status === "on_hold"
                ? "subscription.on_hold"
                : remoteSub.status === "past_due"
                  ? "subscription.past_due"
                  : remoteSub.status === "paused"
                    ? "subscription.paused"
                    : "subscription.updated";
        const synced = await applyDodoSubscriptionEventTx(tx, mode, eventType, remoteSub, null, now, {
          allowMissing: true,
        });
        if (synced.applied) summary.syncedSubscriptions += 1;
      });
    } catch {
      summary.errors += 1;
    }
  }

  // 3. Reconcile missed refunds/disputes on recent unrevoked one-time TOPUP grants (90-day dispute window)
  const topupLookback = new Date(now.getTime() - 90 * 86_400_000);
  const topupGrants = await db
    .select({
      providerPaymentId: creditGrants.providerPaymentId,
    })
    .from(creditGrants)
    .where(and(
      eq(creditGrants.mode, mode),
      eq(creditGrants.source, "TOPUP"),
      isNotNull(creditGrants.providerPaymentId),
      isNull(creditGrants.revokedAt),
      gte(creditGrants.createdAt, topupLookback),
    ))
    .orderBy(desc(creditGrants.createdAt))
    .limit(limit);

  for (const grant of topupGrants) {
    const paymentId = grant.providerPaymentId;
    if (!paymentId) continue;
    try {
      const payment = await client.payments.retrieve(paymentId);
      const succeededRefund = payment.refunds?.find((entry) => entry.status === "succeeded");
      const hasRefund =
        payment.refund_status === "full"
        || payment.refund_status === "partial"
        || Boolean(succeededRefund);
      const isPartial = payment.refund_status === "partial" || Boolean(succeededRefund?.is_partial);
      const adverseDispute = payment.disputes
        ?.map((entry) => disputeReasonCode(entry.dispute_status))
        .find((code): code is BillingReviewReasonCode => code !== null) ?? null;
      if (hasRefund || adverseDispute) {
        await db.transaction(async (tx) => {
          await holdRefundedCredits(tx, paymentId, mode, now, {
            isPartial,
            reasonCode: adverseDispute ?? (isPartial ? "PARTIAL_REFUND" : "REFUND_SPENT_CREDITS"),
          });
        });
        summary.syncedRefunds += 1;
      }
    } catch {
      summary.errors += 1;
    }
  }

  const refSync = await reconcilePendingRefundReferences(db, mode, now);
  summary.errors += refSync.errors;

  await db
    .insert(appSettings)
    .values({
      key: DODO_RECONCILIATION_SETTING_KEY,
      value: summary,
      updatedBy: options?.actorUserId ?? null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        value: summary,
        updatedBy: options?.actorUserId ?? null,
        updatedAt: now,
      },
    })
    .catch(() => undefined);

  return summary;
}
