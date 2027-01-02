import "server-only";
import { and, desc, eq, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database, Transaction } from "@/db/connect";
import { getDatabase } from "@/db/client";
import {
  accountBans, auditLogs, billingReviews, creditGrants, creditLedger, generationJobs, generationOutbox,
  mockSubscriptions, plans, storedImages, user,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode } from "@/lib/config";
import { userAvatarUrl } from "@/modules/asset/avatar";
import { deleteAssetObject } from "@/modules/asset/storage";
import { grantCredit, lockVerifiedOwner } from "@/modules/credit/ledger";
import { releaseGeneration } from "@/modules/generation/service";
import { activeBanPredicate } from "@/modules/account/moderation";
import { accountStatusFilterSchema } from "@/modules/account/moderation-contracts";

export const creditAdjustmentInput = z.strictObject({
  requestId: z.uuid(),
  credits: z.number().int().min(1).max(100_000),
  reason: z.string().trim().min(8).max(500),
  confirm: z.literal(true),
});

const reviewNote = z.string().trim().min(8).max(500);
export const billingReviewResolutionInput = z.discriminatedUnion("resolution", [
  z.strictObject({ resolution: z.literal("reconciled"), note: reviewNote }),
  z.strictObject({ resolution: z.literal("declined"), note: reviewNote }),
  z.strictObject({ resolution: z.literal("credited"), note: reviewNote,
    credits: z.number().int().min(1).max(100_000), requestId: z.uuid(), confirm: z.literal(true) }),
]);

function paymentMode() {
  const mode = getPaymentProviderMode();
  return mode === "off" ? "mock" : mode;
}

async function lockCustomerAccount(tx: Transaction, ownerId: string) {
  await lockVerifiedOwner(tx, ownerId);
  const [account] = await tx.select({ role: user.role }).from(user).where(eq(user.id, ownerId)).limit(1);
  if (account?.role !== "user") throw new ApiError(404, "NOT_FOUND", "errors.notFound");
}

const accountIdentity = { id: user.id, name: user.name, email: user.email };
const accountFields = {
  ...accountIdentity, role: user.role, emailVerified: user.emailVerified, image: user.image, createdAt: user.createdAt, deletedAt: user.deletedAt,
};

function matchAccount(term: string) {
  const literal = term.replace(/[\\%_]/g, (character) => `\\${character}`);
  const pattern = `%${literal}%`;
  return or(ilike(user.name, pattern), ilike(user.email, pattern));
}

export async function suggestAccounts(term: string) {
  return getDatabase().select(accountIdentity).from(user)
    .where(matchAccount(term))
    .orderBy(sql`lower(${user.email}) = lower(${term}) desc`, sql`lower(${user.name})`, user.id)
    .limit(6);
}

export async function listAdminAccounts({ q, cursor, page, limit = 20, status = "all" }: {
  q?: string; cursor?: string; page?: number; limit?: number; status?: z.infer<typeof accountStatusFilterSchema>;
} = {}) {
  const db = getDatabase();
  const safeLimit = Math.min(Math.max(limit, 1), 100);
  const now = new Date();
  const activeBan = and(eq(accountBans.userId, user.id), activeBanPredicate(now), isNull(user.deletedAt));
  const statusMatch = status === "banned" ? isNotNull(accountBans.id)
    : status === "active" ? and(isNull(accountBans.id), isNull(user.deletedAt))
      : status === "deleted" ? isNotNull(user.deletedAt) : undefined;
  const nameMatch = q ? matchAccount(q) : undefined;
  const match = and(nameMatch, statusMatch);
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(user).leftJoin(accountBans, activeBan)
    .where(match);
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const useCursor = Boolean(cursor && !page);
  const currentPage = useCursor ? 1 : Math.min(Math.max(1, page ?? 1), totalPages);
  const offset = useCursor ? 0 : (currentPage - 1) * safeLimit;
  const beforeCursor = useCursor && cursor ? sql`(${user.createdAt}, ${user.id}) < (
    select ${user.createdAt}, ${user.id} from ${user} left join ${accountBans} on ${activeBan}
    where ${and(eq(user.id, cursor), match)}
  )` : undefined;
  const rows = await db.select({ ...accountFields, banId: accountBans.id, banExpiresAt: accountBans.expiresAt })
    .from(user).leftJoin(accountBans, activeBan).where(and(match, beforeCursor))
    .orderBy(desc(user.createdAt), desc(user.id)).limit(safeLimit + 1).offset(offset);
  const accounts = await withAccountUsage(db, rows.slice(0, safeLimit));
  const items = accounts.map(({ id, name, email, emailVerified, role, plan, avatarUrl, createdAt, deletedAt, banId, banExpiresAt }) => ({
    id, name, email, emailVerified, role, plan, avatarUrl, createdAt: createdAt.toISOString(), deletedAt: deletedAt?.toISOString() ?? null, banId,
    banExpiresAt: banExpiresAt?.toISOString() ?? null,
  }));
  return {
    items,
    nextCursor: rows.length > safeLimit ? items.at(-1)?.id ?? null : null,
    total,
    page: currentPage,
    totalPages,
    limit: safeLimit,
  };
}

export async function lookupAccounts(query: string) {
  const term = query.trim();
  if (term.length < 2) return [];
  const db = getDatabase();
  const rows = await db.select(accountFields).from(user)
    .where(matchAccount(term))
    .orderBy(desc(user.createdAt)).limit(20);
  return withAccountUsage(db, rows);
}

export async function readAdminAccount(id: string) {
  const db = getDatabase();
  const rows = await db.select(accountFields).from(user).where(eq(user.id, id)).limit(1);
  const [account] = await withAccountUsage(db, rows);
  return account ?? null;
}

async function withAccountUsage<T extends Pick<typeof user.$inferSelect, keyof typeof accountFields>>(db: Database, rows: T[]) {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const mode = paymentMode();
  const now = new Date();
  const [subscriptions, balances] = await Promise.all([
    db.select({ ownerUserId: mockSubscriptions.ownerUserId, code: plans.code, version: plans.version,
      periodStart: mockSubscriptions.periodStart, periodEnd: mockSubscriptions.periodEnd,
      endedAt: mockSubscriptions.endedAt })
      .from(mockSubscriptions).innerJoin(plans, eq(plans.id, mockSubscriptions.planId))
      .where(and(inArray(mockSubscriptions.ownerUserId, ids), eq(mockSubscriptions.paymentMode, mode)))
      .orderBy(
        sql`${mockSubscriptions.endedAt} is null desc`,
        desc(mockSubscriptions.periodEnd),
        desc(mockSubscriptions.updatedAt),
      ),
    db.select({ ownerUserId: creditGrants.ownerUserId,
      available: sql<number>`coalesce(sum(case
        when ${creditGrants.revokedAt} is null and (${creditGrants.expiresAt} is null or ${creditGrants.expiresAt} > ${now})
        then ${creditLedger.availableDelta} else 0 end), 0)`.mapWith(Number),
      reserved: sql<number>`coalesce(sum(${creditLedger.reservedDelta}), 0)`.mapWith(Number),
    }).from(creditGrants).innerJoin(creditLedger, eq(creditLedger.grantId, creditGrants.id))
      .where(and(inArray(creditGrants.ownerUserId, ids), eq(creditGrants.mode, mode))).groupBy(creditGrants.ownerUserId),
  ]);
  const subscriptionByOwner = new Map<string, (typeof subscriptions)[number]>();
  for (const item of subscriptions) {
    if (!subscriptionByOwner.has(item.ownerUserId)) {
      subscriptionByOwner.set(item.ownerUserId, item);
    }
  }
  const balanceByOwner = new Map(balances.map((item) => [item.ownerUserId, item]));
  return rows.map((account) => {
    const subscription = subscriptionByOwner.get(account.id);
    const balance = balanceByOwner.get(account.id);
    const current = Boolean(subscription && !subscription.endedAt
      && subscription.periodStart <= now && subscription.periodEnd > now);
    return { ...account, paymentMode: mode,
      avatarUrl: userAvatarUrl(account.id, account.image),
      plan: current && subscription ? `${subscription.code} v${subscription.version}` : "explorer v1",
      periodEnd: current && subscription ? subscription.periodEnd : null,
      availableCredits: balance?.available ?? 0, reservedCredits: balance?.reserved ?? 0 };
  });
}

export async function listAccountCreditLedger(ownerId: string) {
  const db = getDatabase();
  const [account] = await db.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).limit(1);
  if (!account) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return db.select({ id: creditLedger.id, source: creditGrants.source, type: creditLedger.type,
    availableDelta: creditLedger.availableDelta, reservedDelta: creditLedger.reservedDelta,
    createdAt: creditLedger.createdAt })
    .from(creditLedger).innerJoin(creditGrants, eq(creditGrants.id, creditLedger.grantId))
    .where(and(eq(creditLedger.ownerUserId, ownerId), eq(creditGrants.mode, paymentMode())))
    .orderBy(desc(creditLedger.createdAt), desc(creditLedger.id)).limit(50);
}

export async function listAccountCreditLedgerPage(
  ownerId: string,
  options: { page?: number; limit?: number } = {},
) {
  const db = getDatabase();
  const [account] = await db.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).limit(1);
  if (!account) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const where = and(eq(creditLedger.ownerUserId, ownerId), eq(creditGrants.mode, paymentMode()));
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(creditLedger)
    .innerJoin(creditGrants, eq(creditGrants.id, creditLedger.grantId))
    .where(where);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const currentPage = Math.min(Math.max(1, options.page ?? 1), totalPages);
  const items = await db
    .select({
      id: creditLedger.id,
      source: creditGrants.source,
      type: creditLedger.type,
      availableDelta: creditLedger.availableDelta,
      reservedDelta: creditLedger.reservedDelta,
      createdAt: creditLedger.createdAt,
    })
    .from(creditLedger)
    .innerJoin(creditGrants, eq(creditGrants.id, creditLedger.grantId))
    .where(where)
    .orderBy(desc(creditLedger.createdAt), desc(creditLedger.id))
    .limit(limit)
    .offset((currentPage - 1) * limit);
  return { items, total, page: currentPage, totalPages, limit };
}

export async function adjustCredits(actorId: string, ownerId: string, input: z.infer<typeof creditAdjustmentInput>) {
  const db = getDatabase();
  const sourceEvent = `admin-adjustment:${input.requestId}`;
  return db.transaction(async (tx) => {
    await lockCustomerAccount(tx, ownerId);
    const grantId = await grantCredit(tx, ownerId, "ADJUSTMENT", sourceEvent, input.credits, null, paymentMode());
    if (!grantId) {
      const [previous] = await tx.select({ id: creditGrants.id, ownerUserId: creditGrants.ownerUserId,
        totalCredits: creditGrants.totalCredits }).from(creditGrants).where(eq(creditGrants.sourceEvent, sourceEvent));
      const [previousAudit] = previous ? await tx.select({ actorUserId: auditLogs.actorUserId, details: auditLogs.details })
        .from(auditLogs).where(and(eq(auditLogs.action, "credit.manual_adjustment"), eq(auditLogs.entityId, previous.id))).limit(1) : [];
      if (previous && previousAudit && previous.ownerUserId === ownerId && previous.totalCredits === input.credits
        && previousAudit.actorUserId === actorId && previousAudit.details.requestId === input.requestId
        && previousAudit.details.reason === input.reason && previousAudit.details.credits === input.credits) {
        return { grantId: previous.id, credits: previous.totalCredits, duplicate: true };
      }
      throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "errors.idempotencyConflict");
    }
    await tx.insert(auditLogs).values({ actorUserId: actorId, action: "credit.manual_adjustment",
      entityType: "credit_grant", entityId: grantId,
      details: { ownerUserId: ownerId, credits: input.credits, reason: input.reason, requestId: input.requestId } });
    return { grantId, credits: input.credits, duplicate: false };
  });
}

export async function resolveBillingReview(actorId: string, reviewId: string, input: z.infer<typeof billingReviewResolutionInput>) {
  const db = getDatabase();
  return db.transaction(async (tx) => {
    const [review] = await tx.select().from(billingReviews).where(eq(billingReviews.id, reviewId)).for("update");
    if (!review) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    await lockCustomerAccount(tx, review.ownerUserId);

    if (review.resolvedAt) {
      const [priorAudit] = await tx.select({ actorUserId: auditLogs.actorUserId, details: auditLogs.details })
        .from(auditLogs).where(and(eq(auditLogs.action, "billing.review.resolved"), eq(auditLogs.entityId, review.id))).limit(1);
      const sameCredit = input.resolution !== "credited" || Boolean(priorAudit
        && priorAudit.details.requestId === input.requestId && priorAudit.details.credits === input.credits);
      if (review.resolution === input.resolution && review.note === input.note && review.resolvedBy === actorId && sameCredit) {
        return review;
      }
      throw new ApiError(409, "BILLING_REVIEW_CONFLICT", "admin.reviewConflict");
    }

    let grantId: string | null = null;
    if (input.resolution === "credited") {
      const sourceEvent = `billing-review:${review.id}:${input.requestId}`;
      const mode = z.enum(["mock", "test", "live"]).parse(review.paymentMode);
      grantId = await grantCredit(tx, review.ownerUserId, "ADJUSTMENT", sourceEvent, input.credits,
        null, mode);
      if (!grantId) {
        const [existingGrant] = await tx.select({ id: creditGrants.id, ownerUserId: creditGrants.ownerUserId,
          totalCredits: creditGrants.totalCredits }).from(creditGrants).where(eq(creditGrants.sourceEvent, sourceEvent));
        if (!existingGrant || existingGrant.ownerUserId !== review.ownerUserId || existingGrant.totalCredits !== input.credits) {
          throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "errors.idempotencyConflict");
        }
        grantId = existingGrant.id;
      }
    }

    const [resolved] = await tx.update(billingReviews).set({ resolvedAt: new Date(), resolvedBy: actorId,
      resolution: input.resolution, note: input.note }).where(and(
      eq(billingReviews.id, reviewId), isNull(billingReviews.resolvedAt),
    )).returning();
    if (!resolved) throw new ApiError(409, "BILLING_REVIEW_CONFLICT", "admin.reviewConflict");
    await tx.insert(auditLogs).values({ actorUserId: actorId, action: "billing.review.resolved",
      entityType: "billing_review", entityId: resolved.id,
      details: { ownerUserId: resolved.ownerUserId, intentId: resolved.intentId,
        providerPaymentId: resolved.providerPaymentId, resolution: input.resolution,
        ...(input.resolution === "credited" ? { requestId: input.requestId, credits: input.credits, grantId } : {}) } });
    if (grantId && input.resolution === "credited") {
      await tx.insert(auditLogs).values({ actorUserId: actorId, action: "credit.manual_adjustment",
        entityType: "credit_grant", entityId: grantId,
        details: { ownerUserId: review.ownerUserId, credits: input.credits, reason: input.note,
          requestId: input.requestId } });
    }
    return resolved;
  });
}

export const reconciliationJobResolutionInput = z.strictObject({
  action: z.enum(["release", "recover"]),
  note: reviewNote,
});

export async function resolveReconciliationJob(
  actorId: string,
  jobId: string,
  input: z.infer<typeof reconciliationJobResolutionInput>,
) {
  const db = getDatabase();
  const now = new Date();
  const { result, unreadyAssetToDelete } = await db.transaction(async (tx) => {
    const [jobMeta] = await tx
      .select({ ownerUserId: generationJobs.ownerUserId })
      .from(generationJobs)
      .where(eq(generationJobs.id, jobId))
      .limit(1);
    if (!jobMeta) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    await tx.select({ id: user.id }).from(user).where(eq(user.id, jobMeta.ownerUserId)).for("update");
    const [job] = await tx
      .select()
      .from(generationJobs)
      .where(eq(generationJobs.id, jobId))
      .for("update");
    if (!job) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    if (job.status !== "RECONCILIATION") {
      throw new ApiError(409, "RECONCILIATION_CONFLICT", "admin.reconciliationConflict");
    }

    if (input.action === "recover") {
      if (!job.providerRequestId) {
        throw new ApiError(409, "RECONCILIATION_NO_PROVIDER_ID", "admin.reconciliationNoProviderId");
      }
      const [requeued] = await tx
        .update(generationJobs)
        .set({
          status: "QUEUED",
          providerState: "SUBMITTED",
          attempts: 0,
          cancelRequestedAt: null,
          leaseUntil: null,
          attemptToken: null,
          errorCode: null,
          updatedAt: now,
        })
        .where(and(eq(generationJobs.id, jobId), eq(generationJobs.status, "RECONCILIATION")))
        .returning();
      await tx
        .insert(generationOutbox)
        .values({ jobId, publishedAt: null, notBefore: now })
        .onConflictDoUpdate({
          target: generationOutbox.jobId,
          set: { publishedAt: null, notBefore: now },
        });
      await tx.insert(auditLogs).values({
        actorUserId: actorId,
        action: "generation.reconciliation.recovered",
        entityType: "generation_job",
        entityId: jobId,
        details: {
          ownerUserId: job.ownerUserId,
          providerRequestId: job.providerRequestId,
          note: input.note,
        },
      });
      return { result: requeued, unreadyAssetToDelete: null };
    }

    const [unreadyAsset] = await tx
      .select({ id: storedImages.id, assetType: storedImages.assetType })
      .from(storedImages)
      .where(and(eq(storedImages.generationJobId, jobId), isNull(storedImages.readyAt)))
      .limit(1);

    await releaseGeneration(tx, job.ownerUserId, jobId, "FAILED", now, "ADMIN_RELEASED");
    const [released] = await tx
      .select()
      .from(generationJobs)
      .where(eq(generationJobs.id, jobId))
      .limit(1);
    await tx.insert(auditLogs).values({
      actorUserId: actorId,
      action: "generation.reconciliation.released",
      entityType: "generation_job",
      entityId: jobId,
      details: {
        ownerUserId: job.ownerUserId,
        providerRequestId: job.providerRequestId,
        note: input.note,
      },
    });
    return {
      result: released,
      unreadyAssetToDelete: unreadyAsset
        ? {
            ownerUserId: job.ownerUserId,
            universeId: job.universeId,
            assetType: unreadyAsset.assetType,
            id: unreadyAsset.id,
          }
        : null,
    };
  });

  if (unreadyAssetToDelete) {
    await deleteAssetObject(
      unreadyAssetToDelete.ownerUserId,
      unreadyAssetToDelete.universeId,
      unreadyAssetToDelete.assetType,
      unreadyAssetToDelete.id,
    ).catch(() => undefined);
  }
  return result;
}
