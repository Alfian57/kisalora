import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import type { Database, Transaction } from "@/db/connect";
import {
  accountBanAppeals,
  accountBans,
  billingReviews,
  creatorProfiles,
  exportJobs,
  generationJobs,
  mockSubscriptions,
  renderJobs,
  storedImages,
  user,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { recordConfigAudit } from "@/modules/admin/audit-writer";
import { dodoClient } from "@/modules/billing/dodo-provider";
import { releaseGeneration } from "@/modules/generation/service";
import type { AccountBanInput, ActiveBan, AdminBanAppeal, BanAppeal, BanAppealDecisionInput, BanAppealInput } from "./moderation-contracts";

import { activeBanPredicate, findActiveAccountBan, notActivelyBanned } from "./ban-predicate";

export { activeBanPredicate, notActivelyBanned };

function banDto(row: Pick<typeof accountBans.$inferSelect, "id" | "reason" | "createdAt" | "expiresAt">): ActiveBan {
  return { id: row.id, reason: row.reason, createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt?.toISOString() ?? null };
}

function appealDto(row: typeof accountBanAppeals.$inferSelect): BanAppeal {
  return { id: row.id, message: row.message, status: row.status, createdAt: row.createdAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null, decisionNote: row.decisionNote };
}

function isActive(ban: typeof accountBans.$inferSelect, now: Date) {
  return !ban.liftedAt && (!ban.expiresAt || ban.expiresAt > now);
}

export async function getActiveAccountBan(userId: string, db: Database | Transaction = getDatabase(), now = new Date()): Promise<ActiveBan | null> {
  return findActiveAccountBan(db, userId, now);
}

export async function getAccountBanContext(userId: string, includeLatest = false) {
  const db = getDatabase();
  const activeBan = await getActiveAccountBan(userId, db);
  let ban = activeBan;
  if (!ban && includeLatest) {
    const [latest] = await db.select().from(accountBans).where(eq(accountBans.userId, userId))
      .orderBy(desc(accountBans.createdAt), desc(accountBans.id)).limit(1);
    if (latest) ban = banDto(latest);
  }
  if (!ban) return null;
  const [appeal] = await db.select().from(accountBanAppeals).where(eq(accountBanAppeals.banId, ban.id)).limit(1);
  const result = appeal ? appealDto(appeal) : null;
  if (!activeBan && result?.status === "pending") result.status = "closed";

  const providerMode = getPaymentProviderMode();
  const billingMode = providerMode === "test" || providerMode === "live" ? providerMode : "mock";
  const dodoEnabled = (providerMode === "test" || providerMode === "live") && paymentAvailable();
  const [subscription] = activeBan
    ? await db
        .select({
          periodStart: mockSubscriptions.periodStart,
          periodEnd: mockSubscriptions.periodEnd,
          endedAt: mockSubscriptions.endedAt,
          cancelAtPeriodEnd: mockSubscriptions.cancelAtPeriodEnd,
          providerCustomerId: mockSubscriptions.providerCustomerId,
          providerSubscriptionId: mockSubscriptions.providerSubscriptionId,
        })
        .from(mockSubscriptions)
        .where(and(eq(mockSubscriptions.ownerUserId, userId), eq(mockSubscriptions.paymentMode, billingMode)))
        .limit(1)
    : [];
  const now = new Date();
  const canCancelSubscription = Boolean(
    paymentAvailable()
      && subscription
      && !subscription.endedAt
      && subscription.periodStart <= now
      && subscription.periodEnd > now
      && !subscription.cancelAtPeriodEnd
      && (billingMode === "mock" || Boolean(subscription.providerSubscriptionId)),
  );
  const canOpenBillingPortal = Boolean(
    dodoEnabled
      && (subscription?.providerCustomerId || subscription?.providerSubscriptionId),
  );

  return {
    ban,
    active: Boolean(activeBan),
    appeal: result,
    selfService: { canCancelSubscription, canOpenBillingPortal },
  };
}

async function lockCustomer(tx: Transaction, userId: string) {
  const [target] = await tx.select({ role: user.role, deletedAt: user.deletedAt }).from(user)
    .where(eq(user.id, userId)).for("update");
  if (!target || target.deletedAt) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  if (target.role !== "user") throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
}

function changed() {
  return new ApiError(409, "BAN_STATE_CHANGED", "errors.banStateChanged");
}

async function closePendingAppeal(tx: Transaction, banId: string, now: Date, actorId: string | null, note: string | null) {
  await tx.update(accountBanAppeals).set({ status: "closed", reviewedAt: now, reviewedBy: actorId, decisionNote: note })
    .where(and(eq(accountBanAppeals.banId, banId), eq(accountBanAppeals.status, "pending")));
}

export async function changeAccountBan(actorId: string, userId: string, input: AccountBanInput) {
  const db = getDatabase();
  const isPermanentBan = input.action === "ban" && input.durationDays === null;
  const currentPayMode = getPaymentProviderMode();

  let creatorSlug: string | null = null;
  const subsToCancel: Array<{ subscriptionId: string; paymentMode: "test" | "live" }> = [];
  const result = await db.transaction(async (tx) => {
    await lockCustomer(tx, userId);
    const now = new Date();
    const [profile] = await tx
      .select({ slug: creatorProfiles.slug })
      .from(creatorProfiles)
      .where(eq(creatorProfiles.ownerUserId, userId))
      .limit(1);
    creatorSlug = profile?.slug ?? null;

    const [current] = await tx.select().from(accountBans)
      .where(and(eq(accountBans.userId, userId), isNull(accountBans.liftedAt))).for("update");
    const active = current && isActive(current, now);
    if (input.action === "ban") {
      if (active) throw changed();
      if (current) {
        await tx.update(accountBans).set({ liftedAt: current.expiresAt ?? now }).where(eq(accountBans.id, current.id));
        await closePendingAppeal(tx, current.id, now, null, null);
      }
      const expiresAt = input.durationDays === null ? null : new Date(now.getTime() + input.durationDays * 86_400_000);
      const [ban] = await tx.insert(accountBans).values({ userId, bannedBy: actorId, reason: input.reason, createdAt: now, expiresAt }).returning();

      if (isPermanentBan) {
        const activeGenJobs = await tx
          .select({ id: generationJobs.id })
          .from(generationJobs)
          .where(
            and(
              eq(generationJobs.ownerUserId, userId),
              inArray(generationJobs.status, ["QUEUED", "PROCESSING", "SAVING"]),
            ),
          );
        for (const job of activeGenJobs) {
          await releaseGeneration(tx, userId, job.id, "CANCELLED", now, "ACCOUNT_BANNED");
        }
        const cancelledRenders = await tx
          .update(renderJobs)
          .set({ status: "FAILED", errorCode: "ACCOUNT_BANNED", attempt: null, updatedAt: now })
          .where(and(eq(renderJobs.ownerUserId, userId), inArray(renderJobs.status, ["QUEUED", "PROCESSING"])))
          .returning({ outputAssetId: renderJobs.outputAssetId });
        if (cancelledRenders.length > 0) {
          await tx
            .update(storedImages)
            .set({ bytes: 1 })
            .where(
              and(
                inArray(storedImages.id, cancelledRenders.map((r) => r.outputAssetId)),
                isNull(storedImages.readyAt),
              ),
            );
        }
        await tx
          .update(exportJobs)
          .set({ status: "EXPIRED", errorCode: "ACCOUNT_BANNED", attemptToken: null, storageKey: null, updatedAt: now })
          .where(
            and(
              eq(exportJobs.ownerUserId, userId),
              ne(exportJobs.kind, "account_export"),
              inArray(exportJobs.status, ["QUEUED", "PROCESSING"]),
            ),
          );
        const activeRemoteSubs = await tx
          .select({
            paymentMode: mockSubscriptions.paymentMode,
            providerSubscriptionId: mockSubscriptions.providerSubscriptionId,
            cancelAtPeriodEnd: mockSubscriptions.cancelAtPeriodEnd,
          })
          .from(mockSubscriptions)
          .where(
            and(
              eq(mockSubscriptions.ownerUserId, userId),
              isNull(mockSubscriptions.endedAt),
              isNotNull(mockSubscriptions.providerSubscriptionId),
            ),
          );
        if (paymentAvailable() && (currentPayMode === "test" || currentPayMode === "live")) {
          for (const sub of activeRemoteSubs) {
            if (sub.cancelAtPeriodEnd || !sub.providerSubscriptionId) continue;
            if (sub.paymentMode !== currentPayMode) continue;
            subsToCancel.push({
              subscriptionId: sub.providerSubscriptionId,
              paymentMode: currentPayMode,
            });
          }
        }
        await tx
          .update(mockSubscriptions)
          .set({ cancelAtPeriodEnd: true, updatedAt: now })
          .where(and(eq(mockSubscriptions.ownerUserId, userId), isNull(mockSubscriptions.endedAt)));
      }

      await recordConfigAudit(tx, { actorUserId: actorId, action: "account.banned", entityType: "account", entityId: userId,
        extra: { banId: ban.id, expiresAt: expiresAt?.toISOString() ?? null } });
      return { ban: banDto(ban) };
    }
    if (!current || !active || current.id !== input.banId) throw changed();
    await tx.update(accountBans).set({ liftedAt: now, liftedBy: actorId, liftReason: input.reason }).where(eq(accountBans.id, current.id));
    await closePendingAppeal(tx, current.id, now, actorId, input.reason);
    await recordConfigAudit(tx, { actorUserId: actorId, action: "account.unbanned", entityType: "account", entityId: userId,
      extra: { banId: current.id } });
    return { ban: null };
  });

  // Cancel remote Dodo recurring billing AFTER committing the ban so failed or
  // conflicting ban requests never cancel an active customer's subscription.
  const failedRemoteCancels: Array<{ subscriptionId: string; paymentMode: "test" | "live" }> = [];
  for (const sub of subsToCancel) {
    try {
      await dodoClient(sub.paymentMode).subscriptions.update(sub.subscriptionId, {
        cancel_at_next_billing_date: true,
      });
    } catch {
      failedRemoteCancels.push(sub);
    }
  }
  if (failedRemoteCancels.length > 0) {
    await db
      .insert(billingReviews)
      .values(
        failedRemoteCancels.map((fc) => ({
          ownerUserId: userId,
          providerPaymentId: fc.subscriptionId.slice(0, 80),
          paymentMode: fc.paymentMode,
          reasonCode: "ACCOUNT_BAN_CANCEL_FAILED",
        })),
      )
      .onConflictDoNothing()
      .catch(() => undefined);
  }

  const tagsToInvalidate = [
    CacheTag.templateLibrary,
    ...(creatorSlug ? [CacheTag.portfolioCreator(creatorSlug)] : []),
  ];
  await invalidateCacheTags(tagsToInvalidate, { revalidateNext: true }).catch(() => undefined);
  return result;
}

export async function submitBanAppeal(userId: string, input: BanAppealInput) {
  return getDatabase().transaction(async (tx) => {
    await lockCustomer(tx, userId);
    const [ban] = await tx.select().from(accountBans)
      .where(and(eq(accountBans.id, input.banId), eq(accountBans.userId, userId), activeBanPredicate(new Date()))).for("update");
    if (!ban) throw changed();
    const [appeal] = await tx.insert(accountBanAppeals).values({ banId: ban.id, message: input.message })
      .onConflictDoNothing({ target: accountBanAppeals.banId }).returning();
    if (!appeal) throw new ApiError(409, "APPEAL_ALREADY_SUBMITTED", "errors.appealAlreadySubmitted");
    return appealDto(appeal);
  });
}

export async function listAdminBanAppeals(options: { page?: number; limit?: number } = {}) {
  const db = getDatabase();
  const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
  const now = new Date();
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(accountBanAppeals);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(Math.max(1, options.page ?? 1), totalPages);
  const rows = await db.select({ appeal: accountBanAppeals, ban: accountBans, name: user.name, email: user.email })
    .from(accountBanAppeals).innerJoin(accountBans, eq(accountBanAppeals.banId, accountBans.id)).innerJoin(user, eq(accountBans.userId, user.id))
    .orderBy(sql`case when ${accountBanAppeals.status} = 'pending' and ${activeBanPredicate(now)} then 0 else 1 end`, desc(accountBanAppeals.createdAt), desc(accountBanAppeals.id))
    .limit(limit).offset((page - 1) * limit);
  const items: AdminBanAppeal[] = rows.map(({ appeal, ban, name, email }) => {
    const banActive = isActive(ban, now);
    const data = appealDto(appeal);
    return { ...data, status: data.status === "pending" && !banActive ? "closed" : data.status,
      ban: banDto(ban), banActive, accountId: ban.userId, name, email };
  });
  return { items, total, page, totalPages, limit, nextCursor: page < totalPages ? items.at(-1)?.id ?? null : null };
}

export async function reviewBanAppeal(actorId: string, appealId: string, input: BanAppealDecisionInput) {
  return getDatabase().transaction(async (tx) => {
    const [target] = await tx.select({ userId: accountBans.userId }).from(accountBanAppeals)
      .innerJoin(accountBans, eq(accountBanAppeals.banId, accountBans.id)).where(eq(accountBanAppeals.id, appealId));
    if (!target) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    await lockCustomer(tx, target.userId);
    const [appeal] = await tx.select().from(accountBanAppeals).where(eq(accountBanAppeals.id, appealId)).for("update");
    if (!appeal || appeal.status !== "pending") throw changed();
    const now = new Date();
    const [ban] = await tx.select().from(accountBans).where(eq(accountBans.id, appeal.banId)).for("update");
    if (!ban || !isActive(ban, now)) throw changed();
    const [updated] = await tx.update(accountBanAppeals).set({ status: input.decision, reviewedAt: now, reviewedBy: actorId, decisionNote: input.note })
      .where(eq(accountBanAppeals.id, appealId)).returning();
    if (input.decision === "accepted") {
      await tx.update(accountBans).set({ liftedAt: now, liftedBy: actorId, liftReason: input.note }).where(eq(accountBans.id, ban.id));
    }
    await recordConfigAudit(tx, { actorUserId: actorId, action: `account.appeal.${input.decision}`, entityType: "account", entityId: target.userId,
      extra: { banId: ban.id, appealId } });
    return { dto: appealDto(updated), targetUserId: target.userId, lifted: input.decision === "accepted" };
  }).then(async ({ dto, targetUserId, lifted }) => {
    if (lifted) {
      const [profile] = await getDatabase()
        .select({ slug: creatorProfiles.slug })
        .from(creatorProfiles)
        .where(eq(creatorProfiles.ownerUserId, targetUserId))
        .limit(1);
      await invalidateCacheTags(
        [CacheTag.templateLibrary, ...(profile?.slug ? [CacheTag.portfolioCreator(profile.slug)] : [])],
        { revalidateNext: true },
      ).catch(() => undefined);
    }
    return dto;
  });
}

export async function listAccountBanHistory(userId: string) {
  const now = new Date();
  const rows = await getDatabase().select({ ban: accountBans, appeal: accountBanAppeals }).from(accountBans)
    .leftJoin(accountBanAppeals, eq(accountBanAppeals.banId, accountBans.id)).where(eq(accountBans.userId, userId))
    .orderBy(desc(accountBans.createdAt), desc(accountBans.id)).limit(50);
  return rows.map(({ ban, appeal }) => ({ ...banDto(ban), active: isActive(ban, now), liftedAt: ban.liftedAt?.toISOString() ?? null,
    liftReason: ban.liftReason, appeal: appeal ? appealDto(appeal) : null }));
}
