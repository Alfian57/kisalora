import { and, count, desc, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { billingReviews, creditGrants, creditLedger, storedImages, universes } from "@/db/schema";
import { generationAvailable, getPaymentProviderMode, paymentAvailable, simulationEnabled } from "@/lib/config";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { expireAndReadCredit, lockVerifiedOwner, readWelcomeCreditsAmount, welcomeCredit } from "./ledger";

export async function readUsage(db: Database, ownerId: string, now = new Date()) {
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const plan = await readEffectivePlan(tx, ownerId, now);
    const [{ projectCount }] = await tx.select({ projectCount: count() }).from(universes)
      .where(and(eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)));
    const [{ storageBytes, activeStorageBytes, archivedStorageBytes, reservedStorageBytes }] = await tx.select({
      storageBytes: sql<number>`coalesce(sum(${storedImages.bytes}) FILTER (WHERE ${storedImages.readyAt} IS NOT NULL), 0)`.mapWith(Number),
      activeStorageBytes: sql<number>`coalesce(sum(${storedImages.bytes}) FILTER (WHERE ${storedImages.readyAt} IS NOT NULL AND ${storedImages.archivedAt} IS NULL), 0)`.mapWith(Number),
      archivedStorageBytes: sql<number>`coalesce(sum(${storedImages.bytes}) FILTER (WHERE ${storedImages.readyAt} IS NOT NULL AND ${storedImages.archivedAt} IS NOT NULL), 0)`.mapWith(Number),
      reservedStorageBytes: sql<number>`coalesce(sum(${storedImages.bytes}) FILTER (WHERE ${storedImages.readyAt} IS NULL), 0)`.mapWith(Number),
    }).from(storedImages)
      .innerJoin(universes, eq(universes.id, storedImages.universeId))
      .where(and(eq(storedImages.ownerUserId, ownerId), isNull(universes.deletedAt)));
    const mock = simulationEnabled("generation") || simulationEnabled("payment");
    const walletEnabled = generationAvailable() || paymentAvailable();
    if (walletEnabled) await welcomeCredit(tx, ownerId, await readWelcomeCreditsAmount(tx));
    const { available, reserved } = walletEnabled
      ? await expireAndReadCredit(tx, ownerId, now)
      : { available: 0, reserved: 0 };
    const [review] = walletEnabled ? await tx.select({ id: billingReviews.intentId }).from(billingReviews)
      .where(and(eq(billingReviews.ownerUserId, ownerId), isNull(billingReviews.resolvedAt))) : [];
    return {
      plan: plan.code, periodStart: plan.periodStart, periodEnd: plan.periodEnd,
      cancelAtPeriodEnd: plan.cancelAtPeriodEnd, available, reserved,
      projectCount, projectLimit: plan.limits.universes,
      storageBytes, activeStorageBytes, archivedStorageBytes, reservedStorageBytes, storageLimitBytes: plan.limits.storageBytes,
      mock, underReview: Boolean(review),
    };
  });
}

export async function readLedger(db: Database, ownerId: string, page: { cursor?: string; page?: number; limit: number }) {
  if (!generationAvailable() && !paymentAvailable()) {
    return { items: [], nextCursor: null, total: 0, page: 1, totalPages: 1, limit: page.limit };
  }
  const paymentMode = getPaymentProviderMode() === "off" ? "mock" : getPaymentProviderMode();
  const baseWhere = and(eq(creditLedger.ownerUserId, ownerId), eq(creditGrants.mode, paymentMode));
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: count() })
    .from(creditLedger)
    .innerJoin(creditGrants, eq(creditLedger.grantId, creditGrants.id))
    .where(baseWhere);
  const totalPages = Math.max(1, Math.ceil(total / page.limit));
  const useCursor = Boolean(page.cursor && !page.page);
  const currentPage = useCursor ? 1 : Math.min(Math.max(1, page.page ?? 1), totalPages);
  const offset = useCursor ? 0 : (currentPage - 1) * page.limit;

  const rows = await db.select({
    id: creditLedger.id, type: creditLedger.type, source: creditGrants.source,
    availableDelta: creditLedger.availableDelta, reservedDelta: creditLedger.reservedDelta,
    createdAt: creditLedger.createdAt,
  }).from(creditLedger).innerJoin(creditGrants, eq(creditLedger.grantId, creditGrants.id)).where(and(
    baseWhere,
    useCursor && page.cursor ? sql`(${creditLedger.createdAt}, ${creditLedger.id}) < (
      SELECT created_at, id FROM credit_ledger WHERE owner_user_id = ${ownerId} AND id = ${page.cursor}
    )` : undefined,
  )).orderBy(desc(creditLedger.createdAt), desc(creditLedger.id)).limit(page.limit + 1).offset(offset);
  return {
    items: rows.slice(0, page.limit),
    nextCursor: rows.length > page.limit ? rows[page.limit - 1].id : null,
    total,
    page: currentPage,
    totalPages,
    limit: page.limit,
  };
}
