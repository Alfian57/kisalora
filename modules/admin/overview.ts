import "server-only";
import { readFile, statfs } from "node:fs/promises";
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  appSettings, billingReviews, checkoutIntents, generationJobs, generationOutbox, generationQuotes,
  paymentWebhookEvents, paymentWebhookFailures, renderJobs, storedImages, systemHeartbeats, universes, user,
} from "@/db/schema";
import {
  getGenerationProviderMode,
  getPaymentProviderMode,
  getScratchDir,
  getStorageBackend,
  getStorageRoot,
} from "@/lib/config";
import { ApiError } from "@/lib/http";
import { jakartaStartOfDay, jakartaStartOfMonth } from "@/lib/time/jakarta";
import { STORAGE_HEALTH_SETTING_KEY } from "@/modules/asset/housekeeping";
import { DODO_RECONCILIATION_SETTING_KEY } from "@/modules/billing/reconciliation";
import { getAllProvidersSpendSummary } from "@/modules/generation/budget";
import { activeAiProviders, type ActiveAiProvider } from "@/modules/generation/model-registry";
import { getProviderAvailabilityMap } from "@/modules/generation/provider-availability";

const storageHealthSchema = z.object({
  lastRunAt: z.iso.datetime(),
  backend: z.enum(["local", "s3"]),
  cleanedTempEntries: z.number().int().nonnegative(),
  expiredExports: z.number().int().nonnegative(),
  deletedOrphanExports: z.number().int().nonnegative(),
  checkedAssets: z.number().int().nonnegative(),
  missingAssets: z.number().int().nonnegative(),
  orphanKeysDetected: z.number().int().nonnegative(),
});

const reconciliationStatusSchema = z.object({
  lastRunAt: z.iso.datetime(),
  mode: z.enum(["test", "live"]),
  checkedIntents: z.number().int().nonnegative(),
  fulfilledIntents: z.number().int().nonnegative(),
  cancelledIntents: z.number().int().nonnegative(),
  checkedSubscriptions: z.number().int().nonnegative(),
  syncedRenewals: z.number().int().nonnegative(),
  syncedRefunds: z.number().int().nonnegative(),
  syncedSubscriptions: z.number().int().nonnegative(),
  errors: z.number().int().nonnegative(),
});

const operationalStatus = z.strictObject({
  status: z.enum(["running", "succeeded", "failed"]),
  runId: z.string().max(80).optional(),
  snapshotId: z.string().max(80).optional(),
  startedAtUtc: z.iso.datetime().optional(),
  completedAtUtc: z.iso.datetime().optional(),
});

async function readOperationalStatus(name: "backup.status" | "restore.status") {
  try {
    const file = process.env.KISALORA_OPERATIONS_DIR?.trim()
      ? `${process.env.KISALORA_OPERATIONS_DIR.trim().replace(/\/$/, "")}/${name}`
      : `/run/kisalora-ops/${name}`;
    const parsed = operationalStatus.safeParse(JSON.parse(await readFile(file, "utf8")) as unknown);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function diskCapacity() {
  try {
    const targetPath = getStorageBackend() === "local" ? getStorageRoot() : getScratchDir();
    const disk = await statfs(targetPath, { bigint: true });
    const totalBytes = Number(disk.blocks * disk.bsize);
    const freeBytes = Number(disk.bavail * disk.bsize);
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const usedPercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0;
    const alertLevel: "ok" | "warning" | "critical" =
      usedPercent >= 80 ? "critical" : usedPercent >= 70 ? "warning" : "ok";
    return { totalBytes, freeBytes, usedBytes, usedPercent, alertLevel };
  } catch {
    return null;
  }
}

export async function listOpenBillingReviews(role: string) {
  if (role !== "admin") throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  const db = getDatabase();
  return db.select({
    id: billingReviews.id, ownerUserId: billingReviews.ownerUserId, email: user.email,
    intentId: checkoutIntents.id, providerPaymentId: billingReviews.providerPaymentId,
    reasonCode: billingReviews.reasonCode,
    kind: checkoutIntents.kind, code: checkoutIntents.code,
    priceCents: checkoutIntents.priceCents, currency: checkoutIntents.currency, providerMode: billingReviews.paymentMode,
    createdAt: billingReviews.createdAt,
  }).from(billingReviews).innerJoin(user, eq(user.id, billingReviews.ownerUserId))
    .leftJoin(checkoutIntents, eq(checkoutIntents.id, billingReviews.intentId))
    .where(isNull(billingReviews.resolvedAt)).orderBy(desc(billingReviews.createdAt)).limit(30);
}

export async function listOpenBillingReviewsPage(role: string, options: { page?: number; limit?: number } = {}) {
  if (role !== "admin") throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  const db = getDatabase();
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const where = isNull(billingReviews.resolvedAt);
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(billingReviews)
    .where(where);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const currentPage = Math.min(Math.max(1, options.page ?? 1), totalPages);
  const items = await db.select({
    id: billingReviews.id, ownerUserId: billingReviews.ownerUserId, email: user.email,
    intentId: checkoutIntents.id, providerPaymentId: billingReviews.providerPaymentId,
    reasonCode: billingReviews.reasonCode,
    kind: checkoutIntents.kind, code: checkoutIntents.code,
    priceCents: checkoutIntents.priceCents, currency: checkoutIntents.currency, providerMode: billingReviews.paymentMode,
    createdAt: billingReviews.createdAt,
  }).from(billingReviews).innerJoin(user, eq(user.id, billingReviews.ownerUserId))
    .leftJoin(checkoutIntents, eq(checkoutIntents.id, billingReviews.intentId))
    .where(where)
    .orderBy(desc(billingReviews.createdAt), desc(billingReviews.id))
    .limit(limit)
    .offset((currentPage - 1) * limit);
  return { items, total, page: currentPage, totalPages, limit };
}

export async function adminOperations(role: string) {
  if (role !== "admin") throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  const db = getDatabase();
  const now = new Date();
  const dayStart = jakartaStartOfDay(now);
  const monthStart = jakartaStartOfMonth(now);
  const [
    [{ total: accounts }], [{ total: projects }], [images], [storage], queue, renderQueue,
    [{ pending: pendingOutbox }], [spend], heartbeat, [webhookCount], [{ total: webhookFailureCount }],
    latestWebhook, generationFailures, reconciliationJobs, renderFailures, recentJobs, recentRenders, recentWebhooks,
    failedWebhooks, reconciliationSetting, storageHealthSetting, backups, restore, disk,
  ] = await Promise.all([
    db.select({ total: count() }).from(user).where(isNull(user.deletedAt)),
    db.select({ total: count() }).from(universes).where(isNull(universes.deletedAt)),
    db.select({ images: count(), bytes: sql<number>`coalesce(sum(${storedImages.bytes}), 0)`.mapWith(Number) })
      .from(storedImages).where(and(isNotNull(storedImages.readyAt), eq(storedImages.assetType, "image"))),
    db.select({ files: count(), bytes: sql<number>`coalesce(sum(${storedImages.bytes}), 0)`.mapWith(Number) })
      .from(storedImages).where(isNotNull(storedImages.readyAt)),
    db.select({ status: generationJobs.status, total: count() }).from(generationJobs).groupBy(generationJobs.status),
    db.select({ status: renderJobs.status, total: count() }).from(renderJobs).groupBy(renderJobs.status),
    db.select({ pending: count() }).from(generationOutbox).where(isNull(generationOutbox.publishedAt)),
    db.select({ month: sql<number>`coalesce(sum(${generationJobs.providerBudget}), 0)`.mapWith(Number) })
      .from(generationJobs).where(and(gte(generationJobs.createdAt, monthStart), isNotNull(generationJobs.providerBudget))),
    db.select({ lastSeenAt: systemHeartbeats.lastSeenAt }).from(systemHeartbeats)
      .where(eq(systemHeartbeats.process, "worker")).limit(1),
    db.select({ total: count() }).from(paymentWebhookEvents),
    db.select({ total: count() }).from(paymentWebhookFailures),
    db.select({ eventType: paymentWebhookEvents.eventType, paymentMode: paymentWebhookEvents.paymentMode,
      receivedAt: paymentWebhookEvents.receivedAt }).from(paymentWebhookEvents)
      .orderBy(desc(paymentWebhookEvents.receivedAt)).limit(1),
    db.select({ id: generationJobs.id, status: generationJobs.status, modelCode: generationQuotes.modelCode,
      providerMode: generationQuotes.providerMode, errorCode: generationJobs.errorCode, createdAt: generationJobs.createdAt })
      .from(generationJobs).innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
      .where(inArray(generationJobs.status, ["FAILED", "RECONCILIATION"]))
      .orderBy(desc(generationJobs.updatedAt)).limit(15),
    db.select({ id: generationJobs.id, modelCode: generationQuotes.modelCode,
      providerMode: generationQuotes.providerMode, providerRequestId: generationJobs.providerRequestId,
      errorCode: generationJobs.errorCode, createdAt: generationJobs.createdAt, updatedAt: generationJobs.updatedAt })
      .from(generationJobs).innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
      .where(eq(generationJobs.status, "RECONCILIATION"))
      .orderBy(desc(generationJobs.updatedAt)).limit(20),
    db.select({ id: renderJobs.id, status: renderJobs.status, errorCode: renderJobs.errorCode,
      createdAt: renderJobs.createdAt }).from(renderJobs).where(eq(renderJobs.status, "FAILED"))
      .orderBy(desc(renderJobs.updatedAt)).limit(10),
    db.select({ id: generationJobs.id, status: generationJobs.status, modelCode: generationQuotes.modelCode,
      providerMode: generationQuotes.providerMode, attempts: generationJobs.attempts, errorCode: generationJobs.errorCode,
      updatedAt: generationJobs.updatedAt }).from(generationJobs)
      .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
      .orderBy(desc(generationJobs.updatedAt)).limit(30),
    db.select({ id: renderJobs.id, status: renderJobs.status, errorCode: renderJobs.errorCode,
      updatedAt: renderJobs.updatedAt }).from(renderJobs).orderBy(desc(renderJobs.updatedAt)).limit(20),
    db.select({ eventId: paymentWebhookEvents.eventId, eventType: paymentWebhookEvents.eventType,
      paymentMode: paymentWebhookEvents.paymentMode, receivedAt: paymentWebhookEvents.receivedAt })
      .from(paymentWebhookEvents).orderBy(desc(paymentWebhookEvents.receivedAt)).limit(20),
    db.select({ eventId: paymentWebhookFailures.eventId, paymentMode: paymentWebhookFailures.paymentMode,
      failureCode: paymentWebhookFailures.failureCode, attempts: paymentWebhookFailures.attempts,
      lastSeenAt: paymentWebhookFailures.lastSeenAt }).from(paymentWebhookFailures)
      .orderBy(desc(paymentWebhookFailures.lastSeenAt)).limit(20),
    db.select({ value: appSettings.value }).from(appSettings)
      .where(eq(appSettings.key, DODO_RECONCILIATION_SETTING_KEY)).limit(1),
    db.select({ value: appSettings.value }).from(appSettings)
      .where(eq(appSettings.key, STORAGE_HEALTH_SETTING_KEY)).limit(1),
    readOperationalStatus("backup.status"), readOperationalStatus("restore.status"), diskCapacity(),
  ]);
  const parsedReconciliation = reconciliationStatusSchema.safeParse(reconciliationSetting[0]?.value);
  const parsedStorageHealth = storageHealthSchema.safeParse(storageHealthSetting[0]?.value);
  const backupTimestamp = backups?.completedAtUtc ?? backups?.startedAtUtc ?? null;
  const backupStale = !backupTimestamp
    || (now.getTime() - new Date(backupTimestamp).getTime()) > 24 * 3_600_000
    || backups?.status === "failed";
  const [[todaySpend], providerSpendByProvider, providerAvailability] = await Promise.all([
    db.select({ today: sql<number>`coalesce(sum(${generationJobs.providerBudget}), 0)`.mapWith(Number) })
      .from(generationJobs).where(and(gte(generationJobs.createdAt, dayStart), isNotNull(generationJobs.providerBudget))),
    getAllProvidersSpendSummary(db, now),
    getProviderAvailabilityMap(db),
  ]);
  const byProviderWithStatus = {} as Record<
    ActiveAiProvider,
    (typeof providerSpendByProvider)[ActiveAiProvider] & { enabled: boolean }
  >;
  for (const provider of activeAiProviders) {
    byProviderWithStatus[provider] = {
      ...providerSpendByProvider[provider],
      enabled: providerAvailability[provider],
    };
  }

  const sumBudgetField = (field: "dailyBudgetMicroUsd" | "monthlyBudgetMicroUsd") => {
    const values = activeAiProviders
      .map((p) => providerSpendByProvider[p][field])
      .filter((v): v is number => typeof v === "number" && v > 0);
    return values.length > 0 ? values.reduce((acc, v) => acc + v, 0) : null;
  };
  const ledgerTodayTotal = activeAiProviders.reduce(
    (sum, p) => sum + providerSpendByProvider[p].todayCommittedMicroUsd + providerSpendByProvider[p].todayReservedMicroUsd,
    0,
  );
  const ledgerMonthTotal = activeAiProviders.reduce(
    (sum, p) => sum + providerSpendByProvider[p].monthCommittedMicroUsd + providerSpendByProvider[p].monthReservedMicroUsd,
    0,
  );

  return {
    accounts, universes: projects, images: images.images, imageBytes: images.bytes,
    media: { files: storage.files, bytes: storage.bytes },
    queue: { generation: queue, renders: renderQueue, pendingOutbox, generationFailures, reconciliationJobs, renderFailures, recentJobs, recentRenders },
    provider: {
      generationMode: getGenerationProviderMode(),
      paymentMode: getPaymentProviderMode(),
      estimatedSpendTodayMicroUsd: Math.max(todaySpend?.today ?? 0, ledgerTodayTotal),
      estimatedSpendMonthMicroUsd: Math.max(spend.month, ledgerMonthTotal),
      dailyBudgetMicroUsd: sumBudgetField("dailyBudgetMicroUsd"),
      monthlyBudgetMicroUsd: sumBudgetField("monthlyBudgetMicroUsd"),
      byProvider: byProviderWithStatus,
    },
    worker: { lastSeenAt: heartbeat[0]?.lastSeenAt ?? null },
    billing: { webhookCount: webhookCount.total, webhookFailureCount,
      latestWebhook: latestWebhook[0] ?? null, recentWebhooks, failedWebhooks,
      reconciliation: parsedReconciliation.success ? parsedReconciliation.data : null },
    storage: {
      backend: getStorageBackend(),
      disk,
      backups,
      backupStale,
      restore,
      housekeeping: parsedStorageHealth.success ? parsedStorageHealth.data : null,
    },
  };
}

export async function adminOverview(role: string) {
  const [operations, openReviews] = await Promise.all([adminOperations(role), listOpenBillingReviews(role)]);
  return { ...operations, billing: { ...operations.billing, openReviews } };
}
