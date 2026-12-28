import { createHash } from "node:crypto";
import { and, desc, eq, gt, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import type { Database, Transaction } from "@/db/connect";
import {
  auditLogs,
  billingReviews,
  checkoutIntents,
  projectPasses,
  universes,
  user,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode, paymentAvailable, simulationEnabled } from "@/lib/config";
import { enforceDbRateLimitOn } from "@/lib/rate-limit-core";
import { grantCredit, lockVerifiedOwner } from "@/modules/credit/ledger";
import { createDodoSession, mapDodoUpstreamError } from "./dodo-provider";

export const PROJECT_PASS_PRICE_CENTS = 1499; // $14.99 USD
export const PROJECT_PASS_BONUS_CREDITS = 300;
export const PROJECT_PASS_DURATION_MS = 30 * 24 * 3_600_000; // 30 days

export const purchaseProjectPassInput = z.strictObject({
  universeId: z.uuid(),
  locale: z.enum(["en", "id"]).default("en"),
});

export async function listActiveProjectPasses(db: Database, ownerId: string, now = new Date()) {
  const mode = getPaymentProviderMode();
  if (mode === "off") return [];
  return db
    .select({
      id: projectPasses.id,
      universeId: projectPasses.universeId,
      universeName: universes.name,
      tier: projectPasses.tier,
      startsAt: projectPasses.startsAt,
      expiresAt: projectPasses.expiresAt,
      paymentMode: projectPasses.paymentMode,
    })
    .from(projectPasses)
    .innerJoin(universes, eq(universes.id, projectPasses.universeId))
    .where(
      and(
        eq(projectPasses.ownerUserId, ownerId),
        eq(projectPasses.paymentMode, mode),
        lte(projectPasses.startsAt, now),
        gt(projectPasses.expiresAt, now),
        isNull(projectPasses.revokedAt),
        isNull(universes.deletedAt),
      ),
    )
    .orderBy(desc(projectPasses.expiresAt));
}

export async function activateProjectPassFromIntent(
  tx: Transaction,
  intent: typeof checkoutIntents.$inferSelect,
  providerPaymentId: string | null,
  now = new Date(),
) {
  if (!intent.targetUniverseId) {
    throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  }

  const [existingPass] = await tx
    .select()
    .from(projectPasses)
    .where(eq(projectPasses.checkoutIntentId, intent.id))
    .limit(1);
  if (existingPass) return { pass: existingPass, grantId: intent.grantId ?? null };

  const expiresAt = new Date(now.getTime() + PROJECT_PASS_DURATION_MS);
  const mode = intent.paymentMode === "test" || intent.paymentMode === "live" ? intent.paymentMode : "mock";

  const grantId = await grantCredit(
    tx,
    intent.ownerUserId,
    "PROJECT_PASS",
    `project-pass:${intent.id}`,
    intent.credits,
    expiresAt,
    mode,
    providerPaymentId ?? undefined,
  );

  const [pass] = await tx
    .insert(projectPasses)
    .values({
      ownerUserId: intent.ownerUserId,
      universeId: intent.targetUniverseId,
      paymentMode: mode,
      checkoutIntentId: intent.id,
      providerPaymentId,
      tier: "creator",
      startsAt: now,
      expiresAt,
      createdAt: now,
    })
    .returning();

  await tx
    .update(checkoutIntents)
    .set({
      status: "PAID",
      grantId: grantId ?? intent.grantId,
      providerPaymentId: providerPaymentId ?? intent.providerPaymentId,
      updatedAt: now,
    })
    .where(eq(checkoutIntents.id, intent.id));

  await tx.insert(auditLogs).values({
    actorUserId: intent.ownerUserId,
    action: "billing.project_pass.activated",
    entityType: "project_pass",
    entityId: pass!.id,
    details: {
      universeId: intent.targetUniverseId,
      credits: intent.credits,
      paymentMode: mode,
    },
  });

  return { pass: pass!, grantId: grantId ?? intent.grantId ?? null };
}

export async function createProjectPassCheckout(
  db: Database,
  ownerId: string,
  input: z.infer<typeof purchaseProjectPassInput>,
  idempotencyKey: string,
  now = new Date(),
) {
  const mode = getPaymentProviderMode();
  if (mode === "off") {
    throw new ApiError(503, "PAYMENTS_DISABLED", "errors.unavailable");
  }
  await enforceDbRateLimitOn(db, { key: `project-pass-checkout:${ownerId}`, max: 10, windowSeconds: 60 });

  let liveProductId: string | null = null;
  if (!simulationEnabled("payment")) {
    const dodoEnvKey = `DODO_PRODUCT_PASS_PROJECT_${mode.toUpperCase()}`;
    liveProductId = process.env[dodoEnvKey]?.trim() || null;
    if (!liveProductId || !paymentAvailable() || (mode !== "test" && mode !== "live")) {
      throw new ApiError(503, "PROJECT_PASS_PRODUCT_UNCONFIGURED", "errors.unavailable");
    }
  }

  const intentKey = `project-pass:${createHash("sha256").update(idempotencyKey).digest("hex")}`;

  const prepared = await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);

    const [previous] = await tx
      .select()
      .from(checkoutIntents)
      .where(and(eq(checkoutIntents.ownerUserId, ownerId), eq(checkoutIntents.key, intentKey)))
      .limit(1);
    if (previous) {
      if (previous.targetUniverseId !== input.universeId || previous.kind !== "project_pass") {
        throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "errors.idempotencyConflict");
      }
      return { existing: true as const, intent: previous };
    }

    const [openReview] = await tx
      .select({ id: billingReviews.id })
      .from(billingReviews)
      .where(and(eq(billingReviews.ownerUserId, ownerId), isNull(billingReviews.resolvedAt)))
      .limit(1);
    if (openReview) throw new ApiError(403, "BILLING_REVIEW", "errors.billingReview");

    const [ownedUniverse] = await tx
      .select({ id: universes.id })
      .from(universes)
      .where(and(eq(universes.id, input.universeId), eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)))
      .limit(1);
    if (!ownedUniverse) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const [existingActive] = await tx
      .select({ id: projectPasses.id })
      .from(projectPasses)
      .where(
        and(
          eq(projectPasses.ownerUserId, ownerId),
          eq(projectPasses.universeId, input.universeId),
          eq(projectPasses.paymentMode, mode),
          gt(projectPasses.expiresAt, now),
          isNull(projectPasses.revokedAt),
        ),
      )
      .limit(1);
    if (existingActive) {
      throw new ApiError(409, "PROJECT_PASS_ACTIVE", "errors.validation");
    }
    const [existingPending] = await tx
      .select({ id: checkoutIntents.id })
      .from(checkoutIntents)
      .where(
        and(
          eq(checkoutIntents.ownerUserId, ownerId),
          eq(checkoutIntents.targetUniverseId, input.universeId),
          eq(checkoutIntents.kind, "project_pass"),
          eq(checkoutIntents.paymentMode, mode),
          eq(checkoutIntents.status, "PENDING"),
          gt(checkoutIntents.expiresAt, now),
        ),
      )
      .limit(1);
    if (existingPending) {
      throw new ApiError(409, "CHECKOUT_UNAVAILABLE", "errors.checkoutUnavailable");
    }

    const [intent] = await tx
      .insert(checkoutIntents)
      .values({
        ownerUserId: ownerId,
        key: intentKey,
        kind: "project_pass",
        code: "project_pass",
        billingInterval: "month",
        targetUniverseId: input.universeId,
        priceCents: PROJECT_PASS_PRICE_CENTS,
        originalPriceCents: PROJECT_PASS_PRICE_CENTS,
        discountCents: 0,
        currency: "USD",
        credits: PROJECT_PASS_BONUS_CREDITS,
        status: "PENDING",
        paymentMode: mode,
        expiresAt: new Date(now.getTime() + 900_000),
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (simulationEnabled("payment")) {
      const { pass } = await activateProjectPassFromIntent(tx, intent!, `mock-pass-${intent!.id}`, now);
      return { existing: false as const, intent: { ...intent!, status: "PAID" }, pass, checkoutUrl: null };
    }

    return { existing: false as const, intent: intent!, pass: null, checkoutUrl: null };
  });

  if (prepared.existing) {
    return {
      intentId: prepared.intent.id,
      status: prepared.intent.status,
      priceCents: prepared.intent.priceCents,
      credits: prepared.intent.credits,
      checkoutUrl: prepared.intent.checkoutUrl,
    };
  }

  if (prepared.pass) {
    return {
      intentId: prepared.intent.id,
      status: "PAID",
      priceCents: prepared.intent.priceCents,
      credits: prepared.intent.credits,
      passId: prepared.pass.id,
      expiresAt: prepared.pass.expiresAt,
      checkoutUrl: null,
    };
  }

  // Live / Test Dodo hosted checkout when DODO_PRODUCT_PASS_PROJECT_{TEST|LIVE} is configured
  if (!liveProductId || (mode !== "test" && mode !== "live")) {
    throw new ApiError(503, "PROJECT_PASS_PRODUCT_UNCONFIGURED", "errors.unavailable");
  }

  const [customer] = await db
    .select({ email: user.email, name: user.name })
    .from(user)
    .where(eq(user.id, ownerId))
    .limit(1);

  let session: Awaited<ReturnType<typeof createDodoSession>>;
  try {
    session = await createDodoSession({
      mode,
      kind: "topup",
      code: "project_pass",
      productId: liveProductId,
      expectedPriceCents: PROJECT_PASS_PRICE_CENTS,
      intentId: prepared.intent.id,
      email: customer?.email ?? "",
      name: customer?.name ?? "Creator",
      locale: input.locale,
    });
  } catch (error) {
    await db
      .update(checkoutIntents)
      .set({ status: "CANCELLED", updatedAt: new Date() })
      .where(and(eq(checkoutIntents.id, prepared.intent.id), eq(checkoutIntents.status, "PENDING")));
    throw error instanceof ApiError ? error : mapDodoUpstreamError(error);
  }

  await db
    .update(checkoutIntents)
    .set({
      providerSessionId: session.sessionId,
      checkoutUrl: session.checkoutUrl,
      updatedAt: new Date(),
    })
    .where(eq(checkoutIntents.id, prepared.intent.id));

  return {
    intentId: prepared.intent.id,
    status: "PENDING",
    priceCents: prepared.intent.priceCents,
    credits: prepared.intent.credits,
    checkoutUrl: session.checkoutUrl,
  };
}
