import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database, Transaction } from "@/db/connect";
import { creditTopupPacks } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { recordConfigAudit } from "@/modules/admin/audit-writer";
import { topUpCodes, topUps, type TopUpCode } from "./contracts";

export type TopUpPackView = {
  code: TopUpCode;
  name: string;
  credits: number;
  priceCents: number;
  currency: "USD";
  active: boolean;
  sortOrder: number;
  dodoProductIdTest: string | null;
  dodoProductIdLive: string | null;
};

export const updateTopUpPackInput = z.strictObject({
  name: z.string().trim().min(2).max(80).optional(),
  credits: z.number().int().min(50).max(500_000).optional(),
  priceCents: z.number().int().min(100).max(10_000_000).optional(),
  active: z.boolean().optional(),
  dodoProductIdTest: z.string().trim().max(80).nullable().optional(),
  dodoProductIdLive: z.string().trim().max(80).nullable().optional(),
});

function fallbackPack(code: TopUpCode, index: number): TopUpPackView {
  const def = topUps[code];
  return {
    code,
    name: def.name,
    credits: def.credits,
    priceCents: def.priceCents,
    currency: "USD",
    active: true,
    sortOrder: (index + 1) * 10,
    dodoProductIdTest: process.env[`DODO_PRODUCT_TOPUP_${code.toUpperCase()}_TEST`]?.trim() || null,
    dodoProductIdLive: process.env[`DODO_PRODUCT_TOPUP_${code.toUpperCase()}_LIVE`]?.trim() || null,
  };
}

export async function listTopUpPacks(db: Database | Transaction, options?: { includeInactive?: boolean }): Promise<TopUpPackView[]> {
  const rows = await db
    .select()
    .from(creditTopupPacks)
    .orderBy(asc(creditTopupPacks.sortOrder), asc(creditTopupPacks.code));
  if (rows.length === 0) {
    return topUpCodes.map((code, idx) => fallbackPack(code, idx));
  }
  const filtered = options?.includeInactive ? rows : rows.filter((r) => r.active);
  return filtered.map((r) => ({
    code: r.code as TopUpCode,
    name: r.name,
    credits: r.credits,
    priceCents: r.priceCents,
    currency: "USD" as const,
    active: r.active,
    sortOrder: r.sortOrder,
    dodoProductIdTest: r.dodoProductIdTest,
    dodoProductIdLive: r.dodoProductIdLive,
  }));
}

export async function resolveTopUpPack(
  tx: Database | Transaction,
  code: TopUpCode,
  options?: { includeInactive?: boolean },
): Promise<TopUpPackView> {
  const [row] = await tx
    .select()
    .from(creditTopupPacks)
    .where(eq(creditTopupPacks.code, code))
    .limit(1);
  if (!row) {
    const idx = topUpCodes.indexOf(code);
    if (idx < 0) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    return fallbackPack(code, idx);
  }
  if (!row.active && !options?.includeInactive) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }
  return {
    code: row.code as TopUpCode,
    name: row.name,
    credits: row.credits,
    priceCents: row.priceCents,
    currency: "USD",
    active: row.active,
    sortOrder: row.sortOrder,
    dodoProductIdTest: row.dodoProductIdTest,
    dodoProductIdLive: row.dodoProductIdLive,
  };
}

export async function updateAdminTopUpPack(
  db: Database,
  actorId: string,
  code: TopUpCode,
  raw: z.infer<typeof updateTopUpPackInput>,
) {
  const input = updateTopUpPackInput.parse(raw);
  const now = new Date();
  return db.transaction(async (tx) => {
    const existing = await resolveTopUpPack(tx, code, { includeInactive: true });
    const next = {
      code,
      name: input.name ?? existing.name,
      credits: input.credits ?? existing.credits,
      priceCents: input.priceCents ?? existing.priceCents,
      currency: "USD",
      active: input.active ?? existing.active,
      sortOrder: existing.sortOrder,
      dodoProductIdTest: input.dodoProductIdTest !== undefined ? (input.dodoProductIdTest || null) : existing.dodoProductIdTest,
      dodoProductIdLive: input.dodoProductIdLive !== undefined ? (input.dodoProductIdLive || null) : existing.dodoProductIdLive,
      updatedBy: actorId,
      updatedAt: now,
    };
    const [saved] = await tx
      .insert(creditTopupPacks)
      .values(next)
      .onConflictDoUpdate({
        target: creditTopupPacks.code,
        set: next,
      })
      .returning();
    await recordConfigAudit(tx, {
      actorUserId: actorId,
      action: "topup_pack.updated",
      entityType: "credit_topup_pack",
      entityId: "00000000-0000-0000-0000-000000000000",
      summary: `Updated top-up pack ${code} (${next.credits} cr @ $${(next.priceCents / 100).toFixed(2)})`,
      after: { code, credits: next.credits, priceCents: next.priceCents, active: next.active },
    });
    return saved!;
  });
}
