import { and, count, desc, eq, gte, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { Database, Transaction } from "@/db/connect";
import {
  auditLogs,
  checkoutIntents,
  creditGrants,
  creditLedger,
  mockSubscriptions,
  refundRequests,
  refundRetentionEvents,
  user,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode } from "@/lib/config";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import { dodoClient, type DodoMode } from "./dodo-provider";
import {
  activeRefundRequestStatuses,
  classifyDodoRefundError,
  classifyRefundEligibility,
  refundAlternativeActions,
  refundReasonCategories,
  type AdminRefundListQuery,
  type AdminRefundRequestItem,
  type CheckoutRefundEligibilityDTO,
  type CreateRefundRequestInput,
  type RecordRetentionEventInput,
  type RefundAlternativeAction,
  type RefundInsightsReport,
  type RefundNetworkReferenceType,
  type RefundReasonCategory,
  type RefundRequestSummaryDTO,
  type AdminRefundDecisionInput,
} from "./refund-contracts";
import { executeMockRefundTx, holdRefundedCredits } from "./service";

type RefundRow = typeof refundRequests.$inferSelect;

function activePaymentMode(): "mock" | "test" | "live" {
  const mode = getPaymentProviderMode();
  return mode === "off" ? "mock" : mode;
}

function parseMode(mode: string): "mock" | "test" | "live" {
  if (mode === "test" || mode === "live") return mode;
  return "mock";
}

function normalizeRefType(value: unknown): RefundNetworkReferenceType | null {
  if (
    value === "acquirer_reference_number"
    || value === "system_trace_audit_number"
    || value === "retrieval_reference_number"
    || value === "other"
  ) {
    return value;
  }
  return value ? "other" : null;
}

function toSummaryDTO(row: RefundRow): RefundRequestSummaryDTO {
  return {
    id: row.id,
    checkoutIntentId: row.checkoutIntentId,
    paymentMode: parseMode(row.paymentMode),
    providerPaymentId: row.providerPaymentId,
    status: row.status,
    reasonCategory: row.reasonCategory,
    reasonDetails: row.reasonDetails,
    eligibilityTier: row.eligibilityTier,
    eligibilitySnapshot: row.eligibilitySnapshot,
    dodoRefundId: row.dodoRefundId,
    refundedAmountCents: row.refundedAmountCents,
    refundFeeCents: row.refundFeeCents,
    currency: row.currency,
    networkReference: row.networkReference,
    networkReferenceType: row.networkReferenceType,
    networkReferenceUpdatedAt: row.networkReferenceUpdatedAt?.toISOString() ?? null,
    providerFailureCode: row.providerFailureCode,
    providerFailureMessage: row.providerFailureMessage,
    adminDecisionNote: row.adminDecisionNote,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mockArnFor(requestId: string): string {
  return `MOCK-ARN-${requestId.replaceAll("-", "").slice(0, 16).toUpperCase()}`;
}

async function computeIntentCreditUsage(
  tx: Database | Transaction,
  intent: typeof checkoutIntents.$inferSelect,
): Promise<{ creditsTotal: number; creditsUsed: number }> {
  if (!intent.grantId) {
    return { creditsTotal: intent.credits, creditsUsed: 0 };
  }
  const [primaryGrant] = await tx
    .select({
      id: creditGrants.id,
      totalCredits: creditGrants.totalCredits,
      sourceEvent: creditGrants.sourceEvent,
    })
    .from(creditGrants)
    .where(eq(creditGrants.id, intent.grantId))
    .limit(1);

  if (!primaryGrant) {
    return { creditsTotal: intent.credits, creditsUsed: 0 };
  }

  // Include dripped annual cycle grants if they share the exact annual source prefix.
  const grantIds: string[] = [primaryGrant.id];
  let totalCredits = primaryGrant.totalCredits;
  if (intent.kind === "subscription" && intent.billingInterval === "year") {
    const cycleMatch = primaryGrant.sourceEvent.match(/^(.*):cycle:\d+$/);
    if (cycleMatch) {
      const siblingPrefix = `${cycleMatch[1]}:cycle:%`;
      const siblings = await tx
        .select({ id: creditGrants.id, totalCredits: creditGrants.totalCredits })
        .from(creditGrants)
        .where(and(
          eq(creditGrants.ownerUserId, intent.ownerUserId),
          eq(creditGrants.mode, intent.paymentMode),
          sql`${creditGrants.sourceEvent} LIKE ${siblingPrefix}`,
        ));
      for (const s of siblings) {
        if (s.id === primaryGrant.id) continue;
        grantIds.push(s.id);
        totalCredits += s.totalCredits;
      }
    }
  }

  const [ledgerAgg] = await tx
    .select({
      committed: sql<number>`coalesce(sum(case when ${creditLedger.type} = 'COMMIT' then abs(${creditLedger.reservedDelta}) else 0 end), 0)`.mapWith(Number),
      reserved: sql<number>`coalesce(sum(${creditLedger.reservedDelta}), 0)`.mapWith(Number),
    })
    .from(creditLedger)
    .where(inArray(creditLedger.grantId, grantIds));

  const creditsUsed = Math.max(0, (ledgerAgg?.committed ?? 0) + Math.max(0, ledgerAgg?.reserved ?? 0));
  return { creditsTotal: Math.max(totalCredits, intent.credits), creditsUsed };
}

export async function evaluateCheckoutRefundEligibility(
  db: Database | Transaction,
  ownerId: string,
  checkoutIntentId: string,
  now = new Date(),
): Promise<CheckoutRefundEligibilityDTO> {
  const [intent] = await db
    .select()
    .from(checkoutIntents)
    .where(and(eq(checkoutIntents.id, checkoutIntentId), eq(checkoutIntents.ownerUserId, ownerId)))
    .limit(1);
  if (!intent) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }

  const [{ creditsTotal, creditsUsed }, [latestRow], [activeSub]] = await Promise.all([
    computeIntentCreditUsage(db, intent),
    db
      .select()
      .from(refundRequests)
      .where(and(
        eq(refundRequests.checkoutIntentId, intent.id),
        eq(refundRequests.ownerUserId, ownerId),
      ))
      .orderBy(desc(refundRequests.createdAt), desc(refundRequests.id))
      .limit(1),
    db
      .select({
        cancelAtPeriodEnd: mockSubscriptions.cancelAtPeriodEnd,
        endedAt: mockSubscriptions.endedAt,
        periodEnd: mockSubscriptions.periodEnd,
      })
      .from(mockSubscriptions)
      .where(and(
        eq(mockSubscriptions.ownerUserId, ownerId),
        eq(mockSubscriptions.paymentMode, intent.paymentMode),
        isNull(mockSubscriptions.endedAt),
      ))
      .limit(1),
  ]);

  const billingInterval = intent.billingInterval === "year"
    ? "year"
    : intent.kind === "subscription"
      ? "month"
      : null;

  const { tier, snapshot } = classifyRefundEligibility({
    purchasedAt: intent.updatedAt ?? intent.createdAt,
    now,
    creditsTotal,
    creditsUsed,
    priceCents: intent.priceCents,
    currency: intent.currency,
    kind: intent.kind === "topup" ? "topup" : "subscription",
    code: intent.code,
    billingInterval,
  });

  const hasActiveRequest = Boolean(
    latestRow && activeRefundRequestStatuses.includes(latestRow.status as (typeof activeRefundRequestStatuses)[number]),
  );
  let blockedReason: CheckoutRefundEligibilityDTO["blockedReason"] = null;
  if (intent.status !== "PAID") {
    blockedReason = "NOT_PAID";
  } else if (intent.priceCents <= 0) {
    blockedReason = "ZERO_AMOUNT";
  } else if (hasActiveRequest) {
    blockedReason = "ACTIVE_REQUEST_EXISTS";
  }

  return {
    intentId: intent.id,
    intentStatus: intent.status,
    paymentMode: parseMode(intent.paymentMode),
    canRequest: blockedReason === null,
    blockedReason,
    eligibilityTier: tier,
    snapshot,
    hasActiveAutoRenew: Boolean(activeSub && !activeSub.cancelAtPeriodEnd && activeSub.periodEnd > now),
    latestRequest: latestRow ? toSummaryDTO(latestRow) : null,
  };
}

export async function recordRefundRetentionEvent(
  db: Database,
  ownerId: string,
  input: RecordRetentionEventInput,
) {
  const [intent] = await db
    .select({ id: checkoutIntents.id, paymentMode: checkoutIntents.paymentMode })
    .from(checkoutIntents)
    .where(and(
      eq(checkoutIntents.id, input.checkoutIntentId),
      eq(checkoutIntents.ownerUserId, ownerId),
    ))
    .limit(1);
  if (!intent) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }

  const [created] = await db
    .insert(refundRetentionEvents)
    .values({
      ownerUserId: ownerId,
      checkoutIntentId: intent.id,
      paymentMode: parseMode(intent.paymentMode),
      eventType: input.eventType,
      reasonCategory: input.reasonCategory ?? null,
      alternativeAction: input.alternativeAction ?? null,
    })
    .returning({ id: refundRetentionEvents.id });

  return { id: created!.id, recorded: true };
}

export async function createUserRefundRequest(
  db: Database,
  ownerId: string,
  input: CreateRefundRequestInput,
  now = new Date(),
): Promise<RefundRequestSummaryDTO> {
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [intent] = await tx
      .select()
      .from(checkoutIntents)
      .where(and(
        eq(checkoutIntents.id, input.checkoutIntentId),
        eq(checkoutIntents.ownerUserId, ownerId),
      ))
      .for("update");
    if (!intent) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
    if (intent.status !== "PAID") {
      throw new ApiError(409, "CHECKOUT_NOT_REFUNDABLE", "errors.conflict");
    }
    if (intent.priceCents <= 0) {
      throw new ApiError(422, "NOTHING_TO_REFUND", "errors.validation");
    }

    const [activeExisting] = await tx
      .select({ id: refundRequests.id })
      .from(refundRequests)
      .where(and(
        eq(refundRequests.checkoutIntentId, intent.id),
        inArray(refundRequests.status, [...activeRefundRequestStatuses]),
      ))
      .limit(1);
    if (activeExisting) {
      throw new ApiError(409, "REFUND_REQUEST_EXISTS", "errors.conflict");
    }

    const { creditsTotal, creditsUsed } = await computeIntentCreditUsage(tx, intent);
    const billingInterval = intent.billingInterval === "year"
      ? "year"
      : intent.kind === "subscription"
        ? "month"
        : null;
    const { tier, snapshot } = classifyRefundEligibility({
      purchasedAt: intent.updatedAt ?? intent.createdAt,
      now,
      creditsTotal,
      creditsUsed,
      priceCents: intent.priceCents,
      currency: intent.currency,
      kind: intent.kind === "topup" ? "topup" : "subscription",
      code: intent.code,
      billingInterval,
    });

    const [created] = await tx
      .insert(refundRequests)
      .values({
        ownerUserId: ownerId,
        checkoutIntentId: intent.id,
        paymentMode: parseMode(intent.paymentMode),
        providerPaymentId: intent.providerPaymentId,
        grantId: intent.grantId,
        status: "PENDING_REVIEW",
        reasonCategory: input.reasonCategory,
        reasonDetails: input.reasonDetails,
        eligibilityTier: tier,
        eligibilitySnapshot: snapshot,
        currency: intent.currency,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await tx.insert(refundRetentionEvents).values({
      ownerUserId: ownerId,
      checkoutIntentId: intent.id,
      paymentMode: parseMode(intent.paymentMode),
      eventType: "REQUEST_SUBMITTED",
      reasonCategory: input.reasonCategory,
      refundRequestId: created!.id,
      createdAt: now,
    });

    await tx.insert(auditLogs).values({
      actorUserId: ownerId,
      action: "billing.refund_request.created",
      entityType: "refund_request",
      entityId: created!.id,
      details: {
        checkoutIntentId: intent.id,
        paymentMode: intent.paymentMode,
        reasonCategory: input.reasonCategory,
        eligibilityTier: tier,
        priceCents: intent.priceCents,
      },
    });

    return toSummaryDTO(created!);
  });
}

export async function withdrawUserRefundRequest(
  db: Database,
  ownerId: string,
  requestId: string,
  now = new Date(),
): Promise<RefundRequestSummaryDTO> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(refundRequests)
      .where(and(eq(refundRequests.id, requestId), eq(refundRequests.ownerUserId, ownerId)))
      .for("update");
    if (!existing) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
    if (existing.status !== "PENDING_REVIEW") {
      throw new ApiError(409, "REFUND_NOT_WITHDRAWABLE", "errors.conflict");
    }

    const [updated] = await tx
      .update(refundRequests)
      .set({ status: "WITHDRAWN", updatedAt: now })
      .where(eq(refundRequests.id, requestId))
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId: ownerId,
      action: "billing.refund_request.withdrawn",
      entityType: "refund_request",
      entityId: requestId,
      details: { checkoutIntentId: existing.checkoutIntentId },
    });

    return toSummaryDTO(updated!);
  });
}

export async function syncRefundNetworkReference(
  db: Database,
  actor: { userId: string; role: "user" | "admin" },
  requestId: string,
  now = new Date(),
): Promise<RefundRequestSummaryDTO> {
  const [existing] = await db
    .select()
    .from(refundRequests)
    .where(eq(refundRequests.id, requestId))
    .limit(1);
  if (!existing || (actor.role !== "admin" && existing.ownerUserId !== actor.userId)) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }

  if (existing.paymentMode === "mock") {
    if (existing.status === "REFUNDED" && !existing.networkReference) {
      const [updated] = await db
        .update(refundRequests)
        .set({
          networkReference: mockArnFor(existing.id),
          networkReferenceType: "acquirer_reference_number",
          networkReferenceUpdatedAt: now,
          updatedAt: now,
        })
        .where(eq(refundRequests.id, existing.id))
        .returning();
      return toSummaryDTO(updated!);
    }
    return toSummaryDTO(existing);
  }

  if (!existing.dodoRefundId) {
    return toSummaryDTO(existing);
  }

  const mode: DodoMode = existing.paymentMode === "live" ? "live" : "test";
  const client = dodoClient(mode);
  const remote = await client.refunds.retrieve(existing.dodoRefundId);
  const remoteFee = (remote as unknown as { fee?: { amount?: number } | null }).fee;
  const remoteFeeCents = typeof remoteFee?.amount === "number" && Number.isFinite(remoteFee.amount)
    ? Math.round(remoteFee.amount)
    : existing.refundFeeCents;
  const remoteArn = typeof remote.network_reference === "string" && remote.network_reference.trim()
    ? remote.network_reference.trim().slice(0, 120)
    : existing.networkReference;
  const remoteArnType = remote.network_reference_type
    ? normalizeRefType(remote.network_reference_type)
    : existing.networkReferenceType;
  const remoteArnUpdatedAt = remote.network_reference_updated_at
    ? new Date(remote.network_reference_updated_at)
    : (remoteArn && !existing.networkReference ? now : existing.networkReferenceUpdatedAt);
  const remoteAmountCents = typeof remote.amount === "number" && Number.isFinite(remote.amount)
    ? Math.round(remote.amount)
    : existing.refundedAmountCents;

  const updated = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(refundRequests)
      .where(eq(refundRequests.id, existing.id))
      .for("update");
    if (!locked) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    if (remote.status === "succeeded" && locked.status !== "REFUNDED" && locked.providerPaymentId) {
      await holdRefundedCredits(tx, locked.providerPaymentId, mode, now, {
        isPartial: remote.is_partial === true,
        reasonCode: remote.is_partial === true ? "PARTIAL_REFUND" : "REFUND_SPENT_CREDITS",
      });
    }

    const nextStatus = remote.status === "succeeded"
      ? "REFUNDED"
      : remote.status === "failed" && locked.status !== "REFUNDED"
        ? "FAILED"
        : locked.status;

    const [saved] = await tx
      .update(refundRequests)
      .set({
        status: nextStatus,
        refundedAmountCents: remoteAmountCents,
        refundFeeCents: remoteFeeCents,
        networkReference: remoteArn,
        networkReferenceType: remoteArnType,
        networkReferenceUpdatedAt: remoteArnUpdatedAt,
        completedAt: nextStatus === "REFUNDED" ? (locked.completedAt ?? now) : locked.completedAt,
        providerFailureCode: nextStatus === "FAILED" ? "PROVIDER_REFUND_FAILED" : locked.providerFailureCode,
        updatedAt: now,
      })
      .where(eq(refundRequests.id, locked.id))
      .returning();

    return saved!;
  });

  return toSummaryDTO(updated);
}

export async function reconcilePendingRefundReferences(
  db: Database,
  mode: DodoMode,
  now = new Date(),
): Promise<{ checked: number; updated: number; errors: number }> {
  const cutoff = new Date(now.getTime() - 21 * 86_400_000);
  const candidates = await db
    .select({ id: refundRequests.id, ownerUserId: refundRequests.ownerUserId, status: refundRequests.status, networkReference: refundRequests.networkReference })
    .from(refundRequests)
    .where(and(
      eq(refundRequests.paymentMode, mode),
      isNotNull(refundRequests.dodoRefundId),
      or(
        eq(refundRequests.status, "APPROVED_PROCESSING"),
        and(
          eq(refundRequests.status, "REFUNDED"),
          isNull(refundRequests.networkReference),
          gte(refundRequests.createdAt, cutoff),
        ),
      ),
    ))
    .orderBy(desc(refundRequests.updatedAt))
    .limit(20);

  let updated = 0;
  let errors = 0;
  for (const row of candidates) {
    try {
      const result = await syncRefundNetworkReference(db, { userId: row.ownerUserId, role: "admin" }, row.id, now);
      if (result.status !== row.status || result.networkReference !== row.networkReference) {
        updated += 1;
      }
    } catch {
      errors += 1;
    }
  }
  return { checked: candidates.length, updated, errors };
}

export async function listAdminRefundRequests(
  db: Database,
  query: AdminRefundListQuery,
): Promise<{
  items: AdminRefundRequestItem[];
  pendingCount: number;
  total: number;
  page: number;
  totalPages: number;
  limit: number;
}> {
  const mode = activePaymentMode();
  const pattern = query.q?.trim()
    ? `%${query.q.trim().replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`
    : null;

  const where = and(
    eq(refundRequests.paymentMode, mode),
    query.status !== "all" ? eq(refundRequests.status, query.status) : undefined,
    query.reason !== "all" ? eq(refundRequests.reasonCategory, query.reason) : undefined,
    query.eligibility !== "all" ? eq(refundRequests.eligibilityTier, query.eligibility) : undefined,
    pattern
      ? or(
          ilike(user.email, pattern),
          ilike(user.name, pattern),
          ilike(refundRequests.dodoRefundId, pattern),
          ilike(refundRequests.providerPaymentId, pattern),
          ilike(refundRequests.networkReference, pattern),
        )
      : undefined,
  );

  const [[{ total }], [{ pendingCount }]] = await Promise.all([
    db
      .select({ total: count() })
      .from(refundRequests)
      .innerJoin(user, eq(user.id, refundRequests.ownerUserId))
      .where(where),
    db
      .select({ pendingCount: count() })
      .from(refundRequests)
      .where(and(eq(refundRequests.paymentMode, mode), eq(refundRequests.status, "PENDING_REVIEW"))),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / query.limit));
  const safePage = Math.min(Math.max(1, query.page), totalPages);
  const offset = (safePage - 1) * query.limit;

  const rows = total > 0
    ? await db
        .select({
          request: refundRequests,
          ownerEmail: user.email,
          ownerName: user.name,
        })
        .from(refundRequests)
        .innerJoin(user, eq(user.id, refundRequests.ownerUserId))
        .where(where)
        .orderBy(desc(refundRequests.createdAt), desc(refundRequests.id))
        .limit(query.limit)
        .offset(offset)
    : [];

  return {
    items: rows.map((r) => ({
      ...toSummaryDTO(r.request),
      ownerUserId: r.request.ownerUserId,
      ownerEmail: r.ownerEmail,
      ownerName: r.ownerName,
    })),
    pendingCount,
    total,
    page: safePage,
    totalPages,
    limit: query.limit,
  };
}

export async function decideAdminRefundRequest(
  db: Database,
  adminId: string,
  requestId: string,
  input: AdminRefundDecisionInput,
  now = new Date(),
): Promise<RefundRequestSummaryDTO> {
  if (input.decision === "reject") {
    return db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(refundRequests)
        .where(eq(refundRequests.id, requestId))
        .for("update");
      if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
      if (existing.status !== "PENDING_REVIEW" && existing.status !== "FAILED") {
        throw new ApiError(409, "REFUND_DECISION_CONFLICT", "errors.conflict");
      }

      const [rejected] = await tx
        .update(refundRequests)
        .set({
          status: "REJECTED",
          reviewedBy: adminId,
          reviewedAt: now,
          adminDecisionNote: input.note,
          updatedAt: now,
        })
        .where(eq(refundRequests.id, requestId))
        .returning();

      await tx.insert(auditLogs).values({
        actorUserId: adminId,
        action: "billing.refund_request.rejected",
        entityType: "refund_request",
        entityId: requestId,
        details: {
          ownerUserId: existing.ownerUserId,
          checkoutIntentId: existing.checkoutIntentId,
          reasonCategory: existing.reasonCategory,
          note: input.note,
        },
      });
      return toSummaryDTO(rejected!);
    });
  }

  // Approve path: Phase 1 atomic state transition to APPROVED_PROCESSING
  const claimed = await db.transaction(async (tx) => {
    const [peek] = await tx
      .select({ ownerUserId: refundRequests.ownerUserId })
      .from(refundRequests)
      .where(eq(refundRequests.id, requestId))
      .limit(1);
    if (!peek) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    await lockVerifiedOwner(tx, peek.ownerUserId);

    const [existing] = await tx
      .select()
      .from(refundRequests)
      .where(eq(refundRequests.id, requestId))
      .for("update");
    if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    if (existing.status !== "PENDING_REVIEW" && existing.status !== "FAILED") {
      throw new ApiError(409, "REFUND_DECISION_CONFLICT", "errors.conflict");
    }

    const [intent] = await tx
      .select()
      .from(checkoutIntents)
      .where(eq(checkoutIntents.id, existing.checkoutIntentId))
      .for("update");
    if (!intent) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    // Already refunded upstream (e.g., manual dashboard refund) -> reconcile cleanly
    if (intent.status === "REFUNDED") {
      const [synced] = await tx
        .update(refundRequests)
        .set({
          status: "REFUNDED",
          reviewedBy: adminId,
          reviewedAt: now,
          adminDecisionNote: input.note,
          refundedAmountCents: existing.refundedAmountCents ?? intent.priceCents,
          completedAt: existing.completedAt ?? now,
          providerFailureCode: null,
          providerFailureMessage: null,
          updatedAt: now,
        })
        .where(eq(refundRequests.id, requestId))
        .returning();
      return { kind: "done" as const, dto: toSummaryDTO(synced!) };
    }

    if (intent.status !== "PAID") {
      throw new ApiError(409, "CHECKOUT_NOT_REFUNDABLE", "errors.conflict");
    }

    if (existing.paymentMode === "mock") {
      await executeMockRefundTx(tx, intent, now);
      const arn = mockArnFor(requestId);
      const [refunded] = await tx
        .update(refundRequests)
        .set({
          status: "REFUNDED",
          reviewedBy: adminId,
          reviewedAt: now,
          adminDecisionNote: input.note,
          dodoRefundId: `mock_ref_${requestId.slice(0, 12)}`,
          refundedAmountCents: intent.priceCents,
          networkReference: arn,
          networkReferenceType: "acquirer_reference_number",
          networkReferenceUpdatedAt: now,
          providerFailureCode: null,
          providerFailureMessage: null,
          completedAt: now,
          updatedAt: now,
        })
        .where(eq(refundRequests.id, requestId))
        .returning();
      await tx.insert(auditLogs).values({
        actorUserId: adminId,
        action: "billing.refund_request.approved",
        entityType: "refund_request",
        entityId: requestId,
        details: {
          ownerUserId: existing.ownerUserId,
          checkoutIntentId: intent.id,
          paymentMode: "mock",
          refundedAmountCents: intent.priceCents,
          networkReference: arn,
          note: input.note,
        },
      });
      return { kind: "done" as const, dto: toSummaryDTO(refunded!) };
    }

    const [processing] = await tx
      .update(refundRequests)
      .set({
        status: "APPROVED_PROCESSING",
        reviewedBy: adminId,
        reviewedAt: now,
        adminDecisionNote: input.note,
        providerFailureCode: null,
        providerFailureMessage: null,
        updatedAt: now,
      })
      .where(eq(refundRequests.id, requestId))
      .returning();

    return {
      kind: "dodo" as const,
      mode: existing.paymentMode === "live" ? ("live" as const) : ("test" as const),
      request: processing!,
      intent,
    };
  });

  if (claimed.kind === "done") return claimed.dto;

  const { mode, request, intent } = claimed;
  const paymentId = request.providerPaymentId ?? intent.providerPaymentId;
  if (!paymentId) {
    await db.transaction(async (tx) => {
      await tx
        .update(refundRequests)
        .set({
          status: "FAILED",
          providerFailureCode: "MISSING_PROVIDER_PAYMENT_ID",
          providerFailureMessage: "Missing Dodo Payments payment ID for this checkout intent.",
          updatedAt: now,
        })
        .where(eq(refundRequests.id, requestId));
      await tx.insert(auditLogs).values({
        actorUserId: adminId,
        action: "billing.refund_request.failed",
        entityType: "refund_request",
        entityId: requestId,
        details: { paymentMode: mode, code: "MISSING_PROVIDER_PAYMENT_ID" },
      });
    });
    throw new ApiError(422, "MISSING_PROVIDER_PAYMENT_ID", "errors.validation");
  }

  let remoteRefund: Awaited<ReturnType<ReturnType<typeof dodoClient>["refunds"]["create"]>>;
  try {
    const client = dodoClient(mode);
    remoteRefund = await client.refunds.create(
      {
        payment_id: paymentId,
        reason: `[${request.reasonCategory}] ${input.note}`.slice(0, 3000),
        metadata: {
          kisalora_refund_request_id: requestId,
          kisalora_intent_id: intent.id,
        },
      },
      { idempotencyKey: `kisalora-refund-${requestId}` },
    );
  } catch (error) {
    const classified = classifyDodoRefundError(error);
    await db.transaction(async (tx) => {
      await tx
        .update(refundRequests)
        .set({
          status: "FAILED",
          providerFailureCode: classified.code,
          providerFailureMessage: classified.message,
          updatedAt: now,
        })
        .where(eq(refundRequests.id, requestId));
      await tx.insert(auditLogs).values({
        actorUserId: adminId,
        action: "billing.refund_request.failed",
        entityType: "refund_request",
        entityId: requestId,
        details: {
          ownerUserId: request.ownerUserId,
          paymentMode: mode,
          providerPaymentId: paymentId,
          code: classified.code,
        },
      });
    });
    throw new ApiError(422, classified.code, "errors.validation");
  }

  const remoteFee = (remoteRefund as unknown as { fee?: { amount?: number } | null }).fee;
  const remoteFeeCents = typeof remoteFee?.amount === "number" && Number.isFinite(remoteFee.amount)
    ? Math.round(remoteFee.amount)
    : null;
  const remoteArn = typeof remoteRefund.network_reference === "string" && remoteRefund.network_reference.trim()
    ? remoteRefund.network_reference.trim().slice(0, 120)
    : null;
  const remoteArnType = remoteRefund.network_reference_type
    ? normalizeRefType(remoteRefund.network_reference_type)
    : null;
  const remoteArnUpdatedAt = remoteRefund.network_reference_updated_at
    ? new Date(remoteRefund.network_reference_updated_at)
    : (remoteArn ? now : null);
  const refundedAmountCents = typeof remoteRefund.amount === "number" && Number.isFinite(remoteRefund.amount)
    ? Math.round(remoteRefund.amount)
    : intent.priceCents;

  return db.transaction(async (tx) => {
    if (remoteRefund.status === "succeeded") {
      await holdRefundedCredits(tx, paymentId, mode, now, {
        isPartial: remoteRefund.is_partial === true,
        reasonCode: remoteRefund.is_partial === true ? "PARTIAL_REFUND" : "REFUND_SPENT_CREDITS",
      });
      const [completed] = await tx
        .update(refundRequests)
        .set({
          status: "REFUNDED",
          dodoRefundId: remoteRefund.refund_id,
          refundedAmountCents,
          refundFeeCents: remoteFeeCents,
          networkReference: remoteArn,
          networkReferenceType: remoteArnType,
          networkReferenceUpdatedAt: remoteArnUpdatedAt,
          completedAt: now,
          updatedAt: now,
        })
        .where(eq(refundRequests.id, requestId))
        .returning();
      await tx.insert(auditLogs).values({
        actorUserId: adminId,
        action: "billing.refund_request.approved",
        entityType: "refund_request",
        entityId: requestId,
        details: {
          ownerUserId: request.ownerUserId,
          checkoutIntentId: intent.id,
          paymentMode: mode,
          dodoRefundId: remoteRefund.refund_id,
          refundedAmountCents,
          hasNetworkReference: Boolean(remoteArn),
          note: input.note,
        },
      });
      return toSummaryDTO(completed!);
    }

    if (remoteRefund.status === "failed") {
      const [failed] = await tx
        .update(refundRequests)
        .set({
          status: "FAILED",
          dodoRefundId: remoteRefund.refund_id,
          providerFailureCode: "PROVIDER_REFUND_FAILED",
          providerFailureMessage: "Dodo Payments returned a failed status for this refund.",
          updatedAt: now,
        })
        .where(eq(refundRequests.id, requestId))
        .returning();
      await tx.insert(auditLogs).values({
        actorUserId: adminId,
        action: "billing.refund_request.failed",
        entityType: "refund_request",
        entityId: requestId,
        details: { paymentMode: mode, dodoRefundId: remoteRefund.refund_id, code: "PROVIDER_REFUND_FAILED" },
      });
      return toSummaryDTO(failed!);
    }

    const [submitted] = await tx
      .update(refundRequests)
      .set({
        status: "APPROVED_PROCESSING",
        dodoRefundId: remoteRefund.refund_id,
        refundedAmountCents,
        refundFeeCents: remoteFeeCents,
        networkReference: remoteArn,
        networkReferenceType: remoteArnType,
        networkReferenceUpdatedAt: remoteArnUpdatedAt,
        updatedAt: now,
      })
      .where(eq(refundRequests.id, requestId))
      .returning();
    await tx.insert(auditLogs).values({
      actorUserId: adminId,
      action: "billing.refund_request.submitted_to_provider",
      entityType: "refund_request",
      entityId: requestId,
      details: {
        ownerUserId: request.ownerUserId,
        paymentMode: mode,
        dodoRefundId: remoteRefund.refund_id,
        providerStatus: remoteRefund.status,
      },
    });
    return toSummaryDTO(submitted!);
  });
}

function rangeCutoff(range: RefundInsightsReport["range"], now: Date): Date | null {
  if (range === "all") return null;
  const days = range === "7d" ? 7 : range === "30d" ? 30 : range === "90d" ? 90 : 365;
  return new Date(now.getTime() - days * 86_400_000);
}

export async function getRefundInsightsReport(
  db: Database,
  range: RefundInsightsReport["range"] = "30d",
  now = new Date(),
): Promise<RefundInsightsReport> {
  const mode = activePaymentMode();
  const since = rangeCutoff(range, now);

  const [requestRows, eventRows] = await Promise.all([
    db
      .select({
        request: refundRequests,
        userEmail: user.email,
      })
      .from(refundRequests)
      .innerJoin(user, eq(user.id, refundRequests.ownerUserId))
      .where(and(
        eq(refundRequests.paymentMode, mode),
        since ? gte(refundRequests.createdAt, since) : undefined,
      ))
      .orderBy(desc(refundRequests.createdAt), desc(refundRequests.id)),
    db
      .select({
        eventType: refundRetentionEvents.eventType,
        reasonCategory: refundRetentionEvents.reasonCategory,
        alternativeAction: refundRetentionEvents.alternativeAction,
      })
      .from(refundRetentionEvents)
      .where(and(
        eq(refundRetentionEvents.paymentMode, mode),
        since ? gte(refundRetentionEvents.createdAt, since) : undefined,
      )),
  ]);

  let flowsOpened = 0;
  let reasonsSelected = 0;
  let alternativesChosen = 0;
  const retentionMentions = new Map<RefundReasonCategory, number>();
  const altCounts = new Map<RefundAlternativeAction, number>();

  for (const ev of eventRows) {
    if (ev.eventType === "FLOW_OPENED") flowsOpened += 1;
    if (ev.eventType === "REASON_SELECTED") {
      reasonsSelected += 1;
      if (ev.reasonCategory) {
        retentionMentions.set(ev.reasonCategory, (retentionMentions.get(ev.reasonCategory) ?? 0) + 1);
      }
    }
    if (ev.eventType === "ALTERNATIVE_CHOSEN") {
      alternativesChosen += 1;
      if (ev.alternativeAction) {
        altCounts.set(ev.alternativeAction, (altCounts.get(ev.alternativeAction) ?? 0) + 1);
      }
    }
  }

  let standardEligibleCount = 0;
  let exceptionCount = 0;
  let approvedCount = 0;
  let pendingCount = 0;
  let rejectedCount = 0;
  let failedCount = 0;
  let withdrawnCount = 0;
  let totalRefundedCents = 0;

  const reasonBuckets = new Map<
    RefundReasonCategory,
    { requests: number; approved: number; rejected: number; pending: number; refundedCents: number }
  >(
    refundReasonCategories.map((category) => [
      category,
      { requests: 0, approved: 0, rejected: 0, pending: 0, refundedCents: 0 },
    ]),
  );

  for (const { request } of requestRows) {
    if (request.eligibilityTier === "STANDARD_ELIGIBLE") standardEligibleCount += 1;
    else exceptionCount += 1;

    const bucket = reasonBuckets.get(request.reasonCategory);
    if (bucket) bucket.requests += 1;

    if (request.status === "REFUNDED") {
      approvedCount += 1;
      const cents = request.refundedAmountCents ?? request.eligibilitySnapshot.priceCents;
      totalRefundedCents += cents;
      if (bucket) {
        bucket.approved += 1;
        bucket.refundedCents += cents;
      }
    } else if (request.status === "PENDING_REVIEW" || request.status === "APPROVED_PROCESSING") {
      pendingCount += 1;
      if (bucket) bucket.pending += 1;
    } else if (request.status === "REJECTED") {
      rejectedCount += 1;
      if (bucket) bucket.rejected += 1;
    } else if (request.status === "FAILED") {
      failedCount += 1;
    } else if (request.status === "WITHDRAWN") {
      withdrawnCount += 1;
    }
  }

  const requestsSubmitted = requestRows.length;
  const saveDenominator = flowsOpened > 0 ? flowsOpened : (alternativesChosen + requestsSubmitted);
  const saveRatePct = saveDenominator > 0
    ? Number(((alternativesChosen / saveDenominator) * 100).toFixed(1))
    : 0;

  const byReason = refundReasonCategories
    .map((category) => {
      const b = reasonBuckets.get(category)!;
      return {
        category,
        requests: b.requests,
        approved: b.approved,
        rejected: b.rejected,
        pending: b.pending,
        retentionMentions: retentionMentions.get(category) ?? 0,
        refundedCents: b.refundedCents,
        sharePct: requestsSubmitted > 0 ? Number(((b.requests / requestsSubmitted) * 100).toFixed(1)) : 0,
      };
    })
    .sort((a, b) => b.requests - a.requests || b.retentionMentions - a.retentionMentions);

  const byAlternative = refundAlternativeActions
    .map((action) => {
      const cnt = altCounts.get(action) ?? 0;
      return {
        action,
        count: cnt,
        sharePct: alternativesChosen > 0 ? Number(((cnt / alternativesChosen) * 100).toFixed(1)) : 0,
      };
    })
    .sort((a, b) => b.count - a.count);

  return {
    range,
    paymentMode: mode,
    generatedAt: now.toISOString(),
    funnel: {
      flowsOpened,
      reasonsSelected,
      alternativesChosen,
      saveRatePct,
      requestsSubmitted,
      standardEligibleCount,
      exceptionCount,
      approvedCount,
      pendingCount,
      rejectedCount,
      failedCount,
      withdrawnCount,
      totalRefundedCents,
    },
    byReason,
    byAlternative,
    recentFeedback: requestRows.slice(0, 30).map(({ request, userEmail }) => ({
      id: request.id,
      createdAt: request.createdAt.toISOString(),
      userEmail,
      reasonCategory: request.reasonCategory,
      reasonDetails: request.reasonDetails,
      status: request.status,
      eligibilityTier: request.eligibilityTier,
      productCode: request.eligibilitySnapshot.code,
      kind: request.eligibilitySnapshot.kind,
      priceCents: request.eligibilitySnapshot.priceCents,
      refundedAmountCents: request.refundedAmountCents,
      networkReference: request.networkReference,
    })),
  };
}
