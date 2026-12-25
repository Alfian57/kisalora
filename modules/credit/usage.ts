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
    const [{ storageBytes, reservedStorageBytes }] = await tx.select({
      storageBytes: sql<number>`coalesce(sum(${storedImages.bytes}) FILTER (WHERE ${storedImages.readyAt} IS NOT NULL), 0)`.mapWith(Number),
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
      storageBytes, reservedStorageBytes, storageLimitBytes: plan.limits.storageBytes,
      mock, underReview: Boolean(review),
    };
  });
}

export async function readLedger(db: Database, ownerId: string, page: { cursor?: string; limit: number }) {
  if (!generationAvailable() && !paymentAvailable()) return { items: [], nextCursor: null };
  const paymentMode = getPaymentProviderMode() === "off" ? "mock" : getPaymentProviderMode();
  const rows = await db.select({
    id: creditLedger.id, type: creditLedger.type, source: creditGrants.source,
    availableDelta: creditLedger.availableDelta, reservedDelta: creditLedger.reservedDelta,
    createdAt: creditLedger.createdAt,
  }).from(creditLedger).innerJoin(creditGrants, eq(creditLedger.grantId, creditGrants.id)).where(and(
    eq(creditLedger.ownerUserId, ownerId), eq(creditGrants.mode, paymentMode),
    page.cursor ? sql`(${creditLedger.createdAt}, ${creditLedger.id}) < (
      SELECT created_at, id FROM credit_ledger WHERE owner_user_id = ${ownerId} AND id = ${page.cursor}
    )` : undefined,
  )).orderBy(desc(creditLedger.createdAt), desc(creditLedger.id)).limit(page.limit + 1);
  return { items: rows.slice(0, page.limit), nextCursor: rows.length > page.limit ? rows[page.limit - 1].id : null };
}
