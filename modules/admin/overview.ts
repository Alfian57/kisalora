import "server-only";
import { readFile, statfs } from "node:fs/promises";
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  billingReviews, checkoutIntents, generationJobs, generationOutbox, generationQuotes,
  paymentWebhookEvents, paymentWebhookFailures, renderJobs, storedImages, systemHeartbeats, universes, user,
} from "@/db/schema";
import { getGenerationProviderMode, getPaymentProviderMode, getStorageRoot } from "@/lib/config";
import { ApiError } from "@/lib/http";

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
    const disk = await statfs(getStorageRoot(), { bigint: true });
    const totalBytes = Number(disk.blocks * disk.bsize);
    const freeBytes = Number(disk.bavail * disk.bsize);
    return { totalBytes, freeBytes, usedBytes: Math.max(0, totalBytes - freeBytes) };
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
    kind: checkoutIntents.kind, code: checkoutIntents.code,
    priceCents: checkoutIntents.priceCents, currency: checkoutIntents.currency, providerMode: billingReviews.paymentMode,
    createdAt: billingReviews.createdAt,
  }).from(billingReviews).innerJoin(user, eq(user.id, billingReviews.ownerUserId))
    .leftJoin(checkoutIntents, eq(checkoutIntents.id, billingReviews.intentId))
    .where(isNull(billingReviews.resolvedAt)).orderBy(desc(billingReviews.createdAt)).limit(30);
}

export async function adminOperations(role: string) {
  if (role !== "admin") throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  const db = getDatabase();
  const now = new Date();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [
    [{ total: accounts }], [{ total: projects }], [images], [storage], queue, renderQueue,
    [{ pending: pendingOutbox }], [spend], heartbeat, [webhookCount], [{ total: webhookFailureCount }],
    latestWebhook, generationFailures, renderFailures, recentJobs, recentRenders, recentWebhooks,
    failedWebhooks, backups, restore, disk,
  ] = await Promise.all([
    db.select({ total: count() }).from(user),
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
    readOperationalStatus("backup.status"), readOperationalStatus("restore.status"), diskCapacity(),
  ]);
  const [todaySpend] = await db.select({ today: sql<number>`coalesce(sum(${generationJobs.providerBudget}), 0)`.mapWith(Number) })
    .from(generationJobs).where(and(gte(generationJobs.createdAt, dayStart), isNotNull(generationJobs.providerBudget)));
  const configuredBudget = (key: string) => {
    const value = Number(process.env[key]);
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  };

  return {
    accounts, universes: projects, images: images.images, imageBytes: images.bytes,
    media: { files: storage.files, bytes: storage.bytes },
    queue: { generation: queue, renders: renderQueue, pendingOutbox, generationFailures, renderFailures, recentJobs, recentRenders },
    provider: { generationMode: getGenerationProviderMode(), paymentMode: getPaymentProviderMode(),
      estimatedSpendTodayMicroUsd: todaySpend?.today ?? 0, estimatedSpendMonthMicroUsd: spend.month,
      dailyBudgetMicroUsd: configuredBudget("FAL_DAILY_BUDGET_MICRO_USD"),
      monthlyBudgetMicroUsd: configuredBudget("FAL_MONTHLY_BUDGET_MICRO_USD") },
    worker: { lastSeenAt: heartbeat[0]?.lastSeenAt ?? null },
    billing: { webhookCount: webhookCount.total, webhookFailureCount,
      latestWebhook: latestWebhook[0] ?? null, recentWebhooks, failedWebhooks },
    storage: { disk, backups, restore },
  };
}

export async function adminOverview(role: string) {
  const [operations, openReviews] = await Promise.all([adminOperations(role), listOpenBillingReviews(role)]);
  return { ...operations, billing: { ...operations.billing, openReviews } };
}
