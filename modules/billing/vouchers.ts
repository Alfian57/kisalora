import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database, Transaction } from "@/db/connect";
import { checkoutIntents, plans, voucherAppliesTo, voucherDiscountTypes, voucherRedemptions, vouchers } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { recordConfigAudit } from "@/modules/admin/audit-writer";
import { MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT } from "@/modules/generation/model-registry";
import { resolvePlanPriceCents } from "@/modules/plans/catalog";
import { paidPlans, topUpCodes, topUps } from "./contracts";
import { dodoClient, validateDodoDiscount } from "./dodo-provider";

export const PERMANENT_VOUCHER_CODE = "KISALORA10";

const PAYMENT_FEE_BPS = 750; // 7.5% conservative Dodo MoR + international/FX reserve
const PAYMENT_FEE_FIXED_CENTS = 45; // $0.45 / transaction
const API_CEILING_CENTS_PER_CREDIT = MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT / 10_000; // $0.0042 = 0.42 cents

export const voucherCodeSchema = z
  .string()
  .trim()
  .min(3)
  .max(32)
  .transform((value) => value.toUpperCase())
  .refine((value) => /^[A-Z0-9_-]+$/.test(value), {
    message: "Voucher code may only contain A-Z, 0-9, _ and -.",
  });

export const voucherInput = z
  .strictObject({
    code: voucherCodeSchema,
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(500).default(""),
    discountType: z.enum(voucherDiscountTypes),
    percentBps: z.number().int().min(1).max(10_000).nullable().optional(),
    fixedAmountCents: z.number().int().min(1).max(1_000_000).nullable().optional(),
    maxDiscountCents: z.number().int().min(1).max(1_000_000).nullable().optional(),
    minPurchaseCents: z.number().int().min(0).max(1_000_000).default(0),
    appliesTo: z.enum(voucherAppliesTo).default("all"),
    allowedPlanCodes: z.array(z.string().min(1).max(32)).nullable().optional(),
    startsAt: z.iso.datetime().nullable().optional(),
    expiresAt: z.iso.datetime().nullable().optional(),
    maxTotalUses: z.number().int().min(1).max(10_000_000).nullable().optional(),
    maxUsesPerUser: z.number().int().min(1).max(100_000).nullable().optional(),
    recurringCycles: z.number().int().min(1).max(120).nullable().optional(),
    firstPurchaseOnly: z.boolean().default(false),
    active: z.boolean().default(true),
    dodoDiscountCode: z.string().trim().max(32).transform((v) => v || null).nullable().optional(),
    dodoDiscountId: z.string().trim().max(80).transform((v) => v || null).nullable().optional(),
    confirmLowMargin: z.boolean().optional(),
  })
  .refine(
    (v) => {
      if (v.discountType === "fixed") return Boolean(v.fixedAmountCents && v.fixedAmountCents > 0);
      if (v.discountType === "percentage") return Boolean(v.percentBps && v.percentBps > 0);
      return Boolean(v.percentBps && v.percentBps > 0 && v.maxDiscountCents && v.maxDiscountCents > 0);
    },
    { message: "Discount parameters must match the selected discount type." },
  )
  .refine(
    (v) => !v.startsAt || !v.expiresAt || new Date(v.expiresAt) > new Date(v.startsAt),
    { message: "Expiry date must be after start date." },
  );

export type VoucherDraft = z.infer<typeof voucherInput>;

export type VoucherRule = {
  discountType: (typeof voucherDiscountTypes)[number];
  percentBps: number | null;
  fixedAmountCents: number | null;
  maxDiscountCents: number | null;
  minPurchaseCents: number;
  appliesTo: (typeof voucherAppliesTo)[number];
  allowedPlanCodes: string[] | null;
};

export function calculateVoucherDiscount(priceCents: number, voucher: VoucherRule): {
  originalPriceCents: number;
  discountCents: number;
  finalPriceCents: number;
} {
  const safePrice = Math.max(0, Math.round(priceCents));
  let rawDiscount = 0;
  if (voucher.discountType === "fixed") {
    rawDiscount = voucher.fixedAmountCents ?? 0;
  } else if (voucher.discountType === "percentage") {
    rawDiscount = Math.round((safePrice * (voucher.percentBps ?? 0)) / 10_000);
  } else {
    const pct = Math.round((safePrice * (voucher.percentBps ?? 0)) / 10_000);
    rawDiscount = voucher.maxDiscountCents !== null ? Math.min(pct, voucher.maxDiscountCents) : pct;
  }
  const discountCents = Math.max(0, Math.min(rawDiscount, Math.max(0, safePrice - 1)));
  return {
    originalPriceCents: safePrice,
    discountCents,
    finalPriceCents: Math.max(1, safePrice - discountCents),
  };
}

export type MarginCheckItem = {
  kind: "subscription" | "topup";
  code: string;
  originalPriceCents: number;
  discountCents: number;
  finalPriceCents: number;
  apiCeilingCents: number;
  paymentFeeCents: number;
  variableReserveCents: number;
  contributionCents: number;
  contributionPct: number;
  profitable: boolean;
};

export function evaluateVoucherMargin(
  voucher: VoucherRule,
  planCatalog: Array<{ code: string; priceCents: number; annualPriceCents?: number; credits: number }>,
): { safe: boolean; lowestContributionCents: number; lowestContributionPct: number; items: MarginCheckItem[] } {
  const items: MarginCheckItem[] = [];
  const candidates: Array<{ kind: "subscription" | "topup"; code: string; priceCents: number; credits: number; variableReserveCents: number }> = [];

  if (voucher.appliesTo === "all" || voucher.appliesTo === "subscription") {
    for (const plan of planCatalog) {
      if (plan.priceCents <= 0) continue;
      if (voucher.allowedPlanCodes && voucher.allowedPlanCodes.length > 0 && !voucher.allowedPlanCodes.includes(plan.code)) {
        continue;
      }
      const variableReserve = plan.code === "starter" ? 75 : plan.code === "creator" ? 180 : 450;
      candidates.push({
        kind: "subscription",
        code: plan.code,
        priceCents: plan.priceCents,
        credits: plan.credits,
        variableReserveCents: variableReserve,
      });
      const annualCents = resolvePlanPriceCents(plan, "year");
      if (annualCents > 0) {
        candidates.push({
          kind: "subscription",
          code: `${plan.code}:year`,
          priceCents: annualCents,
          credits: plan.credits * 12,
          variableReserveCents: variableReserve * 12,
        });
      }
    }
  }

  if (voucher.appliesTo === "all" || voucher.appliesTo === "topup") {
    for (const code of topUpCodes) {
      const pack = topUps[code];
      if (voucher.allowedPlanCodes && voucher.allowedPlanCodes.length > 0 && !voucher.allowedPlanCodes.includes(code)) {
        continue;
      }
      candidates.push({
        kind: "topup",
        code,
        priceCents: pack.priceCents,
        credits: pack.credits,
        variableReserveCents: 25,
      });
    }
  }

  for (const item of candidates) {
    if (item.priceCents < voucher.minPurchaseCents) continue;
    const calc = calculateVoucherDiscount(item.priceCents, voucher);
    const apiCeilingCents = Math.round(item.credits * API_CEILING_CENTS_PER_CREDIT);
    const paymentFeeCents = Math.round((calc.finalPriceCents * PAYMENT_FEE_BPS) / 10_000) + PAYMENT_FEE_FIXED_CENTS;
    const contributionCents = calc.finalPriceCents - apiCeilingCents - paymentFeeCents - item.variableReserveCents;
    const contributionPct = calc.finalPriceCents > 0 ? Number(((contributionCents / calc.finalPriceCents) * 100).toFixed(1)) : 0;
    items.push({
      kind: item.kind,
      code: item.code,
      originalPriceCents: calc.originalPriceCents,
      discountCents: calc.discountCents,
      finalPriceCents: calc.finalPriceCents,
      apiCeilingCents,
      paymentFeeCents,
      variableReserveCents: item.variableReserveCents,
      contributionCents,
      contributionPct,
      profitable: contributionCents >= 100 && contributionPct >= 20,
    });
  }

  const lowestContributionCents = items.length ? Math.min(...items.map((i) => i.contributionCents)) : 0;
  const lowestContributionPct = items.length ? Math.min(...items.map((i) => i.contributionPct)) : 0;
  return {
    safe: items.every((i) => i.profitable),
    lowestContributionCents,
    lowestContributionPct,
    items,
  };
}

export const permanentVoucherSeed = {
  code: PERMANENT_VOUCHER_CODE,
  name: "Kisalora Welcome Forever (10% Off)",
  description: "Permanent 10% discount up to $3.00 cap per order across subscriptions and credit top-ups. Engineered for positive contribution margin.",
  discountType: "percentage_capped" as const,
  percentBps: 1000,
  fixedAmountCents: null,
  maxDiscountCents: 300,
  minPurchaseCents: 0,
  appliesTo: "all" as const,
  allowedPlanCodes: null,
  startsAt: null,
  expiresAt: null,
  maxTotalUses: null,
  maxUsesPerUser: null,
  recurringCycles: null,
  firstPurchaseOnly: false,
  active: true,
};

async function resolveItemPrice(
  tx: Transaction | Database,
  kind: "subscription" | "topup",
  code: string,
  interval: "month" | "year" = "month",
): Promise<{ priceCents: number; credits: number }> {
  if (kind === "topup") {
    const pack = topUps[code as keyof typeof topUps];
    if (!pack) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    return { priceCents: pack.priceCents, credits: pack.credits };
  }
  if (!(paidPlans as readonly string[]).includes(code)) {
    throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  }
  const [plan] = await tx
    .select({ priceCents: plans.priceCents, annualPriceCents: plans.annualPriceCents, limits: plans.limits })
    .from(plans)
    .where(and(eq(plans.code, code as (typeof paidPlans)[number]), eq(plans.active, true)))
    .limit(1);
  if (!plan || plan.priceCents <= 0) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return { priceCents: resolvePlanPriceCents(plan, interval), credits: plan.limits.credits };
}

function currentPaymentMode(): "mock" | "test" | "live" {
  const mode = getPaymentProviderMode();
  return mode === "off" ? "mock" : mode;
}

export async function validateVoucherForPurchase(
  tx: Transaction | Database,
  ownerId: string,
  input: {
    code: string;
    kind: "subscription" | "topup";
    itemCode: string;
    originalPriceCents: number;
    paymentMode?: "mock" | "test" | "live";
    now?: Date;
  },
) {
  const now = input.now ?? new Date();
  const paymentMode = input.paymentMode ?? currentPaymentMode();
  const normalizedCode = voucherCodeSchema.parse(input.code);
  const [voucher] = await tx
    .select()
    .from(vouchers)
    .where(eq(vouchers.code, normalizedCode))
    .limit(1);
  if (!voucher) throw new ApiError(404, "VOUCHER_NOT_FOUND", "billing.voucherNotFound");
  if (!voucher.active) throw new ApiError(422, "VOUCHER_INACTIVE", "billing.voucherInactive");
  if ((paymentMode === "test" || paymentMode === "live") && !voucher.dodoDiscountCode?.trim()) {
    throw new ApiError(422, "VOUCHER_UNAVAILABLE_FOR_PROVIDER", "billing.voucherUnavailableForProvider");
  }
  if (voucher.startsAt && voucher.startsAt > now) {
    throw new ApiError(422, "VOUCHER_NOT_STARTED", "billing.voucherNotStarted");
  }
  if (voucher.expiresAt && voucher.expiresAt <= now) {
    throw new ApiError(422, "VOUCHER_EXPIRED", "billing.voucherExpired");
  }
  if (voucher.appliesTo !== "all" && voucher.appliesTo !== input.kind) {
    throw new ApiError(422, "VOUCHER_NOT_APPLICABLE", "billing.voucherNotApplicable");
  }
  if (voucher.allowedPlanCodes && voucher.allowedPlanCodes.length > 0 && !voucher.allowedPlanCodes.includes(input.itemCode)) {
    throw new ApiError(422, "VOUCHER_NOT_APPLICABLE", "billing.voucherNotApplicable");
  }
  if (input.originalPriceCents < voucher.minPurchaseCents) {
    throw new ApiError(422, "VOUCHER_MIN_AMOUNT", "billing.voucherMinAmount");
  }
  if (voucher.firstPurchaseOnly) {
    const [{ paidCount }] = await tx
      .select({ paidCount: count() })
      .from(checkoutIntents)
      .where(and(
        eq(checkoutIntents.ownerUserId, ownerId),
        eq(checkoutIntents.paymentMode, paymentMode),
        inArray(checkoutIntents.status, ["PAID", "REFUNDED"]),
      ));
    if (Number(paidCount) > 0) {
      throw new ApiError(422, "VOUCHER_NOT_APPLICABLE", "billing.voucherFirstPurchaseOnly");
    }
  }
  if (voucher.maxTotalUses !== null) {
    const [{ totalUsed }] = await tx
      .select({ totalUsed: count() })
      .from(voucherRedemptions)
      .innerJoin(checkoutIntents, eq(checkoutIntents.id, voucherRedemptions.checkoutIntentId))
      .where(
        and(
          eq(voucherRedemptions.voucherId, voucher.id),
          eq(voucherRedemptions.paymentMode, paymentMode),
          sql`(
            ${voucherRedemptions.status} = 'REDEEMED'
            OR (${voucherRedemptions.status} = 'RESERVED' AND ${checkoutIntents.status} = 'PENDING' AND ${checkoutIntents.expiresAt} > ${now.toISOString()}::timestamptz)
          )`,
        ),
      );
    if (Number(totalUsed) >= voucher.maxTotalUses) {
      throw new ApiError(422, "VOUCHER_USAGE_EXCEEDED", "billing.voucherUsageExceeded");
    }
  }
  if (voucher.maxUsesPerUser !== null) {
    const [{ userUsed }] = await tx
      .select({ userUsed: count() })
      .from(voucherRedemptions)
      .innerJoin(checkoutIntents, eq(checkoutIntents.id, voucherRedemptions.checkoutIntentId))
      .where(
        and(
          eq(voucherRedemptions.voucherId, voucher.id),
          eq(voucherRedemptions.ownerUserId, ownerId),
          eq(voucherRedemptions.paymentMode, paymentMode),
          sql`(
            ${voucherRedemptions.status} = 'REDEEMED'
            OR (${voucherRedemptions.status} = 'RESERVED' AND ${checkoutIntents.status} = 'PENDING' AND ${checkoutIntents.expiresAt} > ${now.toISOString()}::timestamptz)
          )`,
        ),
      );
    if (Number(userUsed) >= voucher.maxUsesPerUser) {
      throw new ApiError(422, "VOUCHER_USER_LIMIT_EXCEEDED", "billing.voucherUserLimitExceeded");
    }
  }

  const calculation = calculateVoucherDiscount(input.originalPriceCents, {
    discountType: voucher.discountType,
    percentBps: voucher.percentBps,
    fixedAmountCents: voucher.fixedAmountCents,
    maxDiscountCents: voucher.maxDiscountCents,
    minPurchaseCents: voucher.minPurchaseCents,
    appliesTo: voucher.appliesTo,
    allowedPlanCodes: voucher.allowedPlanCodes,
  });

  return {
    voucher,
    ...calculation,
  };
}

export async function previewVoucher(
  db: Database,
  ownerId: string,
  input: { code: string; kind: "subscription" | "topup"; itemCode: string; interval?: "month" | "year" },
) {
  const { priceCents } = await resolveItemPrice(db, input.kind, input.itemCode, input.interval ?? "month");
  const result = await validateVoucherForPurchase(db, ownerId, {
    code: input.code,
    kind: input.kind,
    itemCode: input.itemCode,
    originalPriceCents: priceCents,
  });
  return {
    voucherId: result.voucher.id,
    code: result.voucher.code,
    name: result.voucher.name,
    discountType: result.voucher.discountType,
    originalPriceCents: result.originalPriceCents,
    discountCents: result.discountCents,
    finalPriceCents: result.finalPriceCents,
    recurringCycles: result.voucher.recurringCycles,
    expiresAt: result.voucher.expiresAt?.toISOString() ?? null,
  };
}

export async function reserveVoucherForCheckout(
  tx: Transaction,
  ownerId: string,
  input: {
    voucherId: string;
    checkoutIntentId: string;
    paymentMode: string;
    originalPriceCents: number;
    discountCents: number;
    finalPriceCents: number;
  },
) {
  const [voucher] = await tx
    .select({ maxTotalUses: vouchers.maxTotalUses, maxUsesPerUser: vouchers.maxUsesPerUser })
    .from(vouchers)
    .where(eq(vouchers.id, input.voucherId))
    .for("update");
  // Lazily release expired pending reservations for this voucher in the same payment mode
  await tx.execute(sql`
    UPDATE voucher_redemptions vr
    SET status = 'RELEASED', updated_at = NOW()
    FROM checkout_intents ci
    WHERE vr.checkout_intent_id = ci.id
      AND vr.voucher_id = ${input.voucherId}
      AND vr.payment_mode = ${input.paymentMode}
      AND vr.status = 'RESERVED'
      AND (ci.status <> 'PENDING' OR ci.expires_at <= NOW())
  `);
  if (voucher && voucher.maxTotalUses !== null) {
    const [{ totalUsed }] = await tx
      .select({ totalUsed: count() })
      .from(voucherRedemptions)
      .where(
        and(
          eq(voucherRedemptions.voucherId, input.voucherId),
          eq(voucherRedemptions.paymentMode, input.paymentMode),
          sql`${voucherRedemptions.status} IN ('RESERVED', 'REDEEMED')`,
        ),
      );
    if (Number(totalUsed) >= voucher.maxTotalUses) {
      throw new ApiError(409, "VOUCHER_USAGE_EXCEEDED", "billing.voucherUsageExceeded");
    }
  }
  if (voucher && voucher.maxUsesPerUser !== null) {
    const [{ userUsed }] = await tx
      .select({ userUsed: count() })
      .from(voucherRedemptions)
      .where(
        and(
          eq(voucherRedemptions.voucherId, input.voucherId),
          eq(voucherRedemptions.ownerUserId, ownerId),
          eq(voucherRedemptions.paymentMode, input.paymentMode),
          sql`${voucherRedemptions.status} IN ('RESERVED', 'REDEEMED')`,
        ),
      );
    if (Number(userUsed) >= voucher.maxUsesPerUser) {
      throw new ApiError(409, "VOUCHER_USER_LIMIT_EXCEEDED", "billing.voucherUserLimitExceeded");
    }
  }
  await tx.insert(voucherRedemptions).values({
    voucherId: input.voucherId,
    ownerUserId: ownerId,
    checkoutIntentId: input.checkoutIntentId,
    paymentMode: input.paymentMode,
    originalPriceCents: input.originalPriceCents,
    discountCents: input.discountCents,
    finalPriceCents: input.finalPriceCents,
    status: "RESERVED",
  });
}

export async function settleVoucherRedemption(
  tx: Transaction,
  checkoutIntentId: string,
  status: "REDEEMED" | "RELEASED",
) {
  const allowedStatuses =
    status === "REDEEMED"
      ? inArray(voucherRedemptions.status, ["RESERVED", "RELEASED"])
      : eq(voucherRedemptions.status, "RESERVED");
  await tx
    .update(voucherRedemptions)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(voucherRedemptions.checkoutIntentId, checkoutIntentId), allowedStatuses));
}

export type ActivePromoOffer = {
  code: string;
  name: string;
  description: string;
  discountType: (typeof voucherDiscountTypes)[number];
  percentBps: number | null;
  fixedAmountCents: number | null;
  maxDiscountCents: number | null;
  appliesTo: (typeof voucherAppliesTo)[number];
};

export async function findActivePromoVoucherForUser(
  db: Database | Transaction,
  ownerId: string,
  paymentMode: "mock" | "test" | "live" = currentPaymentMode(),
  now = new Date(),
): Promise<ActivePromoOffer | null> {
  const candidates = await db
    .select()
    .from(vouchers)
    .where(eq(vouchers.active, true))
    .orderBy(desc(vouchers.updatedAt), desc(vouchers.createdAt));

  for (const voucher of candidates) {
    if ((paymentMode === "test" || paymentMode === "live") && !voucher.dodoDiscountCode?.trim()) {
      continue;
    }
    if (voucher.startsAt && voucher.startsAt > now) continue;
    if (voucher.expiresAt && voucher.expiresAt <= now) continue;

    if (voucher.firstPurchaseOnly) {
      const [{ paidCount }] = await db
        .select({ paidCount: count() })
        .from(checkoutIntents)
        .where(and(
          eq(checkoutIntents.ownerUserId, ownerId),
          eq(checkoutIntents.paymentMode, paymentMode),
          inArray(checkoutIntents.status, ["PAID", "REFUNDED"]),
        ));
      if (Number(paidCount) > 0) continue;
    }

    if (voucher.maxTotalUses !== null) {
      const [{ totalUsed }] = await db
        .select({ totalUsed: count() })
        .from(voucherRedemptions)
        .innerJoin(checkoutIntents, eq(checkoutIntents.id, voucherRedemptions.checkoutIntentId))
        .where(and(
          eq(voucherRedemptions.voucherId, voucher.id),
          eq(voucherRedemptions.paymentMode, paymentMode),
          sql`(
            ${voucherRedemptions.status} = 'REDEEMED'
            OR (${voucherRedemptions.status} = 'RESERVED' AND ${checkoutIntents.status} = 'PENDING' AND ${checkoutIntents.expiresAt} > ${now.toISOString()}::timestamptz)
          )`,
        ));
      if (Number(totalUsed) >= voucher.maxTotalUses) continue;
    }

    if (voucher.maxUsesPerUser !== null) {
      const [{ userUsed }] = await db
        .select({ userUsed: count() })
        .from(voucherRedemptions)
        .innerJoin(checkoutIntents, eq(checkoutIntents.id, voucherRedemptions.checkoutIntentId))
        .where(and(
          eq(voucherRedemptions.voucherId, voucher.id),
          eq(voucherRedemptions.ownerUserId, ownerId),
          eq(voucherRedemptions.paymentMode, paymentMode),
          sql`(
            ${voucherRedemptions.status} = 'REDEEMED'
            OR (${voucherRedemptions.status} = 'RESERVED' AND ${checkoutIntents.status} = 'PENDING' AND ${checkoutIntents.expiresAt} > ${now.toISOString()}::timestamptz)
          )`,
        ));
      if (Number(userUsed) >= voucher.maxUsesPerUser) continue;
    }

    return {
      code: voucher.code,
      name: voucher.name,
      description: voucher.description,
      discountType: voucher.discountType,
      percentBps: voucher.percentBps,
      fixedAmountCents: voucher.fixedAmountCents,
      maxDiscountCents: voucher.maxDiscountCents,
      appliesTo: voucher.appliesTo,
    };
  }
  return null;
}

export async function listAdminVouchers(db: Database) {
  const [rows, activePlans, usageRows] = await Promise.all([
    db.select().from(vouchers).orderBy(desc(vouchers.createdAt)),
    db.select({ code: plans.code, priceCents: plans.priceCents, annualPriceCents: plans.annualPriceCents, limits: plans.limits }).from(plans).where(eq(plans.active, true)),
    db
      .select({
        voucherId: voucherRedemptions.voucherId,
        status: voucherRedemptions.status,
        uses: count(),
        totalDiscount: sql<number>`coalesce(sum(${voucherRedemptions.discountCents}), 0)`.mapWith(Number),
      })
      .from(voucherRedemptions)
      .groupBy(voucherRedemptions.voucherId, voucherRedemptions.status),
  ]);

  const planSummaries = activePlans.map((p) => ({
    code: p.code,
    priceCents: p.priceCents,
    annualPriceCents: p.annualPriceCents,
    credits: p.limits.credits,
  }));

  return rows.map((row) => {
    const redeemed = usageRows.find((u) => u.voucherId === row.id && u.status === "REDEEMED");
    const reserved = usageRows.find((u) => u.voucherId === row.id && u.status === "RESERVED");
    const margin = evaluateVoucherMargin(
      {
        discountType: row.discountType,
        percentBps: row.percentBps,
        fixedAmountCents: row.fixedAmountCents,
        maxDiscountCents: row.maxDiscountCents,
        minPurchaseCents: row.minPurchaseCents,
        appliesTo: row.appliesTo,
        allowedPlanCodes: row.allowedPlanCodes,
      },
      planSummaries,
    );
    return {
      ...row,
      startsAt: row.startsAt?.toISOString() ?? null,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      redeemedCount: Number(redeemed?.uses ?? 0),
      reservedCount: Number(reserved?.uses ?? 0),
      totalDiscountCents: Number(redeemed?.totalDiscount ?? 0),
      margin,
    };
  });
}

export async function createAdminVoucher(db: Database, actorId: string, raw: VoucherDraft) {
  const input = voucherInput.parse(raw);
  const activePlans = await db
    .select({ code: plans.code, priceCents: plans.priceCents, annualPriceCents: plans.annualPriceCents, limits: plans.limits })
    .from(plans)
    .where(eq(plans.active, true));
  const margin = evaluateVoucherMargin(
    {
      discountType: input.discountType,
      percentBps: input.percentBps ?? null,
      fixedAmountCents: input.fixedAmountCents ?? null,
      maxDiscountCents: input.maxDiscountCents ?? null,
      minPurchaseCents: input.minPurchaseCents,
      appliesTo: input.appliesTo,
      allowedPlanCodes: input.allowedPlanCodes ?? null,
    },
    activePlans.map((p) => ({ code: p.code, priceCents: p.priceCents, annualPriceCents: p.annualPriceCents, credits: p.limits.credits })),
  );
  if (!margin.safe && !input.confirmLowMargin) {
    throw new ApiError(422, "VOUCHER_MARGIN_UNSAFE", "admin.voucherMarginUnsafe");
  }

  let verifiedDodoCode = input.dodoDiscountCode ?? null;
  let verifiedDodoId = input.dodoDiscountId ?? null;
  const activeMode = getPaymentProviderMode();
  if (verifiedDodoCode && paymentAvailable() && (activeMode === "test" || activeMode === "live")) {
    try {
      const remote = await validateDodoDiscount(dodoClient(activeMode), verifiedDodoCode, {
        discountType: input.discountType,
        percentBps: input.discountType === "fixed" ? null : input.percentBps ?? null,
        fixedAmountCents: input.discountType === "fixed" ? input.fixedAmountCents ?? null : null,
        maxDiscountCents: input.discountType === "percentage_capped" ? input.maxDiscountCents ?? null : null,
        minPurchaseCents: input.minPurchaseCents,
        recurringCycles: input.recurringCycles ?? null,
        startsAt: input.startsAt ? new Date(input.startsAt) : null,
        firstPurchaseOnly: input.firstPurchaseOnly,
      });
      verifiedDodoCode = remote.code;
      verifiedDodoId = remote.discountId;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherUnavailableForProvider");
    }
  } else if (!verifiedDodoCode) {
    verifiedDodoId = null;
  }

  return db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: vouchers.id }).from(vouchers).where(eq(vouchers.code, input.code)).limit(1);
    if (existing) throw new ApiError(409, "VOUCHER_CODE_EXISTS", "admin.voucherCodeExists");
    const [created] = await tx
      .insert(vouchers)
      .values({
        code: input.code,
        name: input.name,
        description: input.description,
        discountType: input.discountType,
        percentBps: input.discountType === "fixed" ? null : input.percentBps ?? null,
        fixedAmountCents: input.discountType === "fixed" ? input.fixedAmountCents ?? null : null,
        maxDiscountCents: input.discountType === "percentage_capped" ? input.maxDiscountCents ?? null : null,
        minPurchaseCents: input.minPurchaseCents,
        appliesTo: input.appliesTo,
        allowedPlanCodes: input.allowedPlanCodes?.length ? input.allowedPlanCodes : null,
        startsAt: input.startsAt ? new Date(input.startsAt) : null,
        expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        maxTotalUses: input.maxTotalUses ?? null,
        maxUsesPerUser: input.maxUsesPerUser ?? null,
        recurringCycles: input.recurringCycles ?? null,
        firstPurchaseOnly: input.firstPurchaseOnly,
        active: input.active,
        dodoDiscountCode: verifiedDodoCode,
        dodoDiscountId: verifiedDodoId,
        createdBy: actorId,
      })
      .returning();
    await recordConfigAudit(tx, {
      actorUserId: actorId,
      action: "voucher.created",
      entityType: "voucher",
      entityId: created.id,
      summary: `Created voucher ${created.code}`,
      after: {
        code: created.code,
        discountType: created.discountType,
        percentBps: created.percentBps,
        fixedAmountCents: created.fixedAmountCents,
        maxDiscountCents: created.maxDiscountCents,
        active: created.active,
        dodoDiscountCode: created.dodoDiscountCode,
        dodoDiscountId: created.dodoDiscountId,
        lowestContributionPct: margin.lowestContributionPct,
      },
    });
    return { ...created, margin };
  });
}

export async function updateAdminVoucher(db: Database, actorId: string, id: string, raw: Partial<VoucherDraft>) {
  const [preExisting] = await db.select().from(vouchers).where(eq(vouchers.id, id)).limit(1);
  if (!preExisting) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const preMerged = voucherInput.parse({
    code: raw.code ?? preExisting.code,
    name: raw.name ?? preExisting.name,
    description: raw.description ?? preExisting.description,
    discountType: raw.discountType ?? preExisting.discountType,
    percentBps: raw.percentBps !== undefined ? raw.percentBps : preExisting.percentBps,
    fixedAmountCents: raw.fixedAmountCents !== undefined ? raw.fixedAmountCents : preExisting.fixedAmountCents,
    maxDiscountCents: raw.maxDiscountCents !== undefined ? raw.maxDiscountCents : preExisting.maxDiscountCents,
    minPurchaseCents: raw.minPurchaseCents ?? preExisting.minPurchaseCents,
    appliesTo: raw.appliesTo ?? preExisting.appliesTo,
    allowedPlanCodes: raw.allowedPlanCodes !== undefined ? raw.allowedPlanCodes : preExisting.allowedPlanCodes,
    startsAt: raw.startsAt !== undefined ? raw.startsAt : preExisting.startsAt?.toISOString() ?? null,
    expiresAt: raw.expiresAt !== undefined ? raw.expiresAt : preExisting.expiresAt?.toISOString() ?? null,
    maxTotalUses: raw.maxTotalUses !== undefined ? raw.maxTotalUses : preExisting.maxTotalUses,
    maxUsesPerUser: raw.maxUsesPerUser !== undefined ? raw.maxUsesPerUser : preExisting.maxUsesPerUser,
    recurringCycles: raw.recurringCycles !== undefined ? raw.recurringCycles : preExisting.recurringCycles,
    firstPurchaseOnly: raw.firstPurchaseOnly ?? preExisting.firstPurchaseOnly,
    active: raw.active ?? preExisting.active,
    dodoDiscountCode: raw.dodoDiscountCode !== undefined ? raw.dodoDiscountCode : preExisting.dodoDiscountCode,
    dodoDiscountId: raw.dodoDiscountId !== undefined ? raw.dodoDiscountId : preExisting.dodoDiscountId,
    confirmLowMargin: raw.confirmLowMargin,
  });

  let verifiedDodoCode = preMerged.dodoDiscountCode ?? null;
  let verifiedDodoId = preMerged.dodoDiscountId ?? null;
  const activeMode = getPaymentProviderMode();
  const dodoRelevantChanged =
    raw.dodoDiscountCode !== undefined
    || raw.discountType !== undefined
    || raw.percentBps !== undefined
    || raw.fixedAmountCents !== undefined
    || raw.maxDiscountCents !== undefined
    || raw.minPurchaseCents !== undefined
    || raw.recurringCycles !== undefined
    || raw.firstPurchaseOnly !== undefined
    || raw.startsAt !== undefined
    || raw.expiresAt !== undefined
    || raw.active === true;
  if (verifiedDodoCode && dodoRelevantChanged && paymentAvailable() && (activeMode === "test" || activeMode === "live")) {
    try {
      const remote = await validateDodoDiscount(dodoClient(activeMode), verifiedDodoCode, {
        discountType: preMerged.discountType,
        percentBps: preMerged.discountType === "fixed" ? null : preMerged.percentBps ?? null,
        fixedAmountCents: preMerged.discountType === "fixed" ? preMerged.fixedAmountCents ?? null : null,
        maxDiscountCents: preMerged.discountType === "percentage_capped" ? preMerged.maxDiscountCents ?? null : null,
        minPurchaseCents: preMerged.minPurchaseCents,
        recurringCycles: preMerged.recurringCycles ?? null,
        startsAt: preMerged.startsAt ? new Date(preMerged.startsAt) : null,
        firstPurchaseOnly: preMerged.firstPurchaseOnly,
      });
      verifiedDodoCode = remote.code;
      verifiedDodoId = remote.discountId;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(422, "VOUCHER_DODO_MISMATCH", "billing.voucherUnavailableForProvider");
    }
  } else if (!verifiedDodoCode) {
    verifiedDodoId = null;
  }

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(vouchers).where(eq(vouchers.id, id)).for("update");
    if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    const merged = voucherInput.parse({
      code: raw.code ?? existing.code,
      name: raw.name ?? existing.name,
      description: raw.description ?? existing.description,
      discountType: raw.discountType ?? existing.discountType,
      percentBps: raw.percentBps !== undefined ? raw.percentBps : existing.percentBps,
      fixedAmountCents: raw.fixedAmountCents !== undefined ? raw.fixedAmountCents : existing.fixedAmountCents,
      maxDiscountCents: raw.maxDiscountCents !== undefined ? raw.maxDiscountCents : existing.maxDiscountCents,
      minPurchaseCents: raw.minPurchaseCents ?? existing.minPurchaseCents,
      appliesTo: raw.appliesTo ?? existing.appliesTo,
      allowedPlanCodes: raw.allowedPlanCodes !== undefined ? raw.allowedPlanCodes : existing.allowedPlanCodes,
      startsAt: raw.startsAt !== undefined ? raw.startsAt : existing.startsAt?.toISOString() ?? null,
      expiresAt: raw.expiresAt !== undefined ? raw.expiresAt : existing.expiresAt?.toISOString() ?? null,
      maxTotalUses: raw.maxTotalUses !== undefined ? raw.maxTotalUses : existing.maxTotalUses,
      maxUsesPerUser: raw.maxUsesPerUser !== undefined ? raw.maxUsesPerUser : existing.maxUsesPerUser,
      recurringCycles: raw.recurringCycles !== undefined ? raw.recurringCycles : existing.recurringCycles,
      firstPurchaseOnly: raw.firstPurchaseOnly ?? existing.firstPurchaseOnly,
      active: raw.active ?? existing.active,
      dodoDiscountCode: verifiedDodoCode,
      dodoDiscountId: verifiedDodoId,
      confirmLowMargin: raw.confirmLowMargin,
    });
    if (merged.code !== existing.code) {
      const [duplicate] = await tx
        .select({ id: vouchers.id })
        .from(vouchers)
        .where(eq(vouchers.code, merged.code))
        .limit(1);
      if (duplicate) throw new ApiError(409, "VOUCHER_CODE_EXISTS", "admin.voucherCodeExists");
    }
    const activePlans = await tx
      .select({ code: plans.code, priceCents: plans.priceCents, annualPriceCents: plans.annualPriceCents, limits: plans.limits })
      .from(plans)
      .where(eq(plans.active, true));
    const margin = evaluateVoucherMargin(
      {
        discountType: merged.discountType,
        percentBps: merged.percentBps ?? null,
        fixedAmountCents: merged.fixedAmountCents ?? null,
        maxDiscountCents: merged.maxDiscountCents ?? null,
        minPurchaseCents: merged.minPurchaseCents,
        appliesTo: merged.appliesTo,
        allowedPlanCodes: merged.allowedPlanCodes ?? null,
      },
      activePlans.map((p) => ({ code: p.code, priceCents: p.priceCents, annualPriceCents: p.annualPriceCents, credits: p.limits.credits })),
    );
    const marginFieldsChanged =
      merged.discountType !== existing.discountType
      || (merged.percentBps ?? null) !== (existing.percentBps ?? null)
      || (merged.fixedAmountCents ?? null) !== (existing.fixedAmountCents ?? null)
      || (merged.maxDiscountCents ?? null) !== (existing.maxDiscountCents ?? null)
      || merged.minPurchaseCents !== existing.minPurchaseCents
      || merged.appliesTo !== existing.appliesTo
      || JSON.stringify(merged.allowedPlanCodes ?? null) !== JSON.stringify(existing.allowedPlanCodes ?? null);
    const activating = !existing.active && merged.active;
    if (merged.active && (activating || marginFieldsChanged) && !margin.safe && !merged.confirmLowMargin) {
      throw new ApiError(422, "VOUCHER_MARGIN_UNSAFE", "admin.voucherMarginUnsafe");
    }

    const [updated] = await tx
      .update(vouchers)
      .set({
        code: merged.code,
        name: merged.name,
        description: merged.description,
        discountType: merged.discountType,
        percentBps: merged.discountType === "fixed" ? null : merged.percentBps ?? null,
        fixedAmountCents: merged.discountType === "fixed" ? merged.fixedAmountCents ?? null : null,
        maxDiscountCents: merged.discountType === "percentage_capped" ? merged.maxDiscountCents ?? null : null,
        minPurchaseCents: merged.minPurchaseCents,
        appliesTo: merged.appliesTo,
        allowedPlanCodes: merged.allowedPlanCodes?.length ? merged.allowedPlanCodes : null,
        startsAt: merged.startsAt ? new Date(merged.startsAt) : null,
        expiresAt: merged.expiresAt ? new Date(merged.expiresAt) : null,
        maxTotalUses: merged.maxTotalUses ?? null,
        maxUsesPerUser: merged.maxUsesPerUser ?? null,
        recurringCycles: merged.recurringCycles ?? null,
        firstPurchaseOnly: merged.firstPurchaseOnly,
        active: merged.active,
        dodoDiscountCode: verifiedDodoCode,
        dodoDiscountId: verifiedDodoId,
        updatedAt: new Date(),
      })
      .where(eq(vouchers.id, id))
      .returning();

    await recordConfigAudit(tx, {
      actorUserId: actorId,
      action: "voucher.updated",
      entityType: "voucher",
      entityId: id,
      summary: `Updated voucher ${updated.code}`,
      before: {
        active: existing.active,
        discountType: existing.discountType,
        percentBps: existing.percentBps,
        fixedAmountCents: existing.fixedAmountCents,
        maxDiscountCents: existing.maxDiscountCents,
        dodoDiscountCode: existing.dodoDiscountCode,
      },
      after: {
        active: updated.active,
        discountType: updated.discountType,
        percentBps: updated.percentBps,
        fixedAmountCents: updated.fixedAmountCents,
        maxDiscountCents: updated.maxDiscountCents,
        dodoDiscountCode: updated.dodoDiscountCode,
        dodoDiscountId: updated.dodoDiscountId,
      },
    });
    return { ...updated, margin };
  });
}

export async function deleteAdminVoucher(db: Database, actorId: string, id: string) {
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(vouchers).where(eq(vouchers.id, id)).for("update");
    if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    const [{ used }] = await tx
      .select({ used: count() })
      .from(voucherRedemptions)
      .where(eq(voucherRedemptions.voucherId, id));
    if (Number(used) > 0) {
      await tx.update(vouchers).set({ active: false, updatedAt: new Date() }).where(eq(vouchers.id, id));
      await recordConfigAudit(tx, {
        actorUserId: actorId,
        action: "voucher.deactivated",
        entityType: "voucher",
        entityId: id,
        summary: `Deactivated used voucher ${existing.code}`,
        before: { active: existing.active },
        after: { active: false },
      });
      return { id, deleted: false, active: false };
    }
    await tx.delete(vouchers).where(eq(vouchers.id, id));
    await recordConfigAudit(tx, {
      actorUserId: actorId,
      action: "voucher.deleted",
      entityType: "voucher",
      entityId: id,
      summary: `Deleted voucher ${existing.code}`,
      before: { code: existing.code },
    });
    return { id, deleted: true };
  });
}
