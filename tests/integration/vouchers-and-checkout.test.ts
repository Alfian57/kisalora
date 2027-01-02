import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { auditLogs, checkoutIntents, user, voucherRedemptions, vouchers } from "@/db/schema";
import {
  createAdminVoucher,
  deleteAdminVoucher,
  listAdminVouchers,
  PERMANENT_VOUCHER_CODE,
  permanentVoucherSeed,
  previewVoucher,
  reserveVoucherForCheckout,
  settleVoucherRedemption,
  updateAdminVoucher,
  voucherInput,
} from "@/modules/billing/vouchers";
import { listTopUpPacks, resolveTopUpPack, updateAdminTopUpPack } from "@/modules/billing/topups";
import { startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("vouchers, profitability guardrail, and redemption lifecycle", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let adminId: string;
  let userId: string;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    const inserted = await setup.db
      .insert(user)
      .values([
        { name: "Admin", email: "voucher-admin@example.test", role: "admin", emailVerified: true },
        { name: "Buyer", email: "voucher-buyer@example.test", role: "user", emailVerified: true },
      ])
      .returning({ id: user.id });
    adminId = inserted[0]!.id;
    userId = inserted[1]!.id;
    await setup.db.insert(vouchers).values(permanentVoucherSeed);
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("previews permanent KISALORA10 safely on subscriptions and top-ups", async () => {
    const subPreview = await previewVoucher(setup.db, userId, {
      code: PERMANENT_VOUCHER_CODE,
      kind: "subscription",
      itemCode: "studio",
    });
    expect(subPreview.discountCents).toBe(300); // 10% of $79.99 = $8.00, capped at $3.00
    expect(subPreview.finalPriceCents).toBe(7699);

    const starterPreview = await previewVoucher(setup.db, userId, {
      code: "kisalora10",
      kind: "subscription",
      itemCode: "starter",
    });
    expect(starterPreview.discountCents).toBe(130); // 10% of $12.99 = $1.30
    expect(starterPreview.finalPriceCents).toBe(1169);

    const topupPreview = await previewVoucher(setup.db, userId, {
      code: PERMANENT_VOUCHER_CODE,
      kind: "topup",
      itemCode: "medium",
    });
    expect(topupPreview.discountCents).toBeGreaterThan(0);
    expect(topupPreview.finalPriceCents).toBeLessThan(topupPreview.originalPriceCents);
  });

  it("enforces margin guardrails on admin create/update and writes audit logs", async () => {
    await expect(
      createAdminVoucher(
        setup.db,
        adminId,
        voucherInput.parse({
          code: "TOOBIG80",
          name: "Unsafe 80%",
          discountType: "percentage",
          percentBps: 8000,
          appliesTo: "all",
          active: true,
        }),
      ),
    ).rejects.toMatchObject({ status: 422 });

    const created = await createAdminVoucher(
      setup.db,
      adminId,
      voucherInput.parse({
        code: "ONEUSE5",
        name: "One Use Five Percent",
        discountType: "percentage",
        percentBps: 500,
        maxTotalUses: 1,
        maxUsesPerUser: 1,
        appliesTo: "subscription",
        active: true,
      }),
    );
    expect(created.code).toBe("ONEUSE5");

    const updated = await updateAdminVoucher(setup.db, adminId, created.id, { active: false });
    expect(updated.active).toBe(false);

    const logs = await setup.db.select().from(auditLogs);
    expect(logs.some((l) => l.action === "voucher.created")).toBe(true);
    expect(logs.some((l) => l.action === "voucher.updated")).toBe(true);

    const list = await listAdminVouchers(setup.db);
    expect(list.some((v) => v.code === PERMANENT_VOUCHER_CODE && v.margin.safe)).toBe(true);

    await deleteAdminVoucher(setup.db, adminId, created.id);
    const afterDelete = await setup.db.select().from(vouchers).where(eq(vouchers.id, created.id));
    expect(afterDelete).toHaveLength(0);
  });

  it("reserves, settles, and enforces per-user caps on checkout vouchers", async () => {
    const single = await createAdminVoucher(
      setup.db,
      adminId,
      voucherInput.parse({
        code: "SINGLE10",
        name: "Single Use 10%",
        discountType: "percentage_capped",
        percentBps: 1000,
        maxDiscountCents: 200,
        maxTotalUses: 1,
        maxUsesPerUser: 1,
        appliesTo: "all",
        active: true,
      }),
    );

    const [intent1] = await setup.db
      .insert(checkoutIntents)
      .values({
        ownerUserId: userId,
        paymentMode: "mock",
        kind: "subscription",
        code: "starter",
        key: "voucher-intent-1",
        priceCents: 810,
        credits: 400,
        currency: "USD",
        voucherId: single.id,
        voucherCode: "SINGLE10",
        originalPriceCents: 900,
        discountCents: 90,
        status: "PENDING",
        expiresAt: new Date(Date.now() + 30 * 60_000),
      })
      .returning({ id: checkoutIntents.id });

    await setup.db.transaction(async (tx) =>
      reserveVoucherForCheckout(tx, userId, {
        voucherId: single.id,
        checkoutIntentId: intent1!.id,
        paymentMode: "mock",
        originalPriceCents: 900,
        discountCents: 90,
        finalPriceCents: 810,
      }),
    );

    const [intent2] = await setup.db
      .insert(checkoutIntents)
      .values({
        ownerUserId: userId,
        paymentMode: "mock",
        kind: "subscription",
        code: "starter",
        key: "voucher-intent-2",
        priceCents: 810,
        credits: 400,
        currency: "USD",
        voucherId: single.id,
        voucherCode: "SINGLE10",
        originalPriceCents: 900,
        discountCents: 90,
        status: "PENDING",
        expiresAt: new Date(Date.now() + 30 * 60_000),
      })
      .returning({ id: checkoutIntents.id });

    // Second concurrent reservation must fail because maxTotalUses = 1
    await expect(
      setup.db.transaction(async (tx) =>
        reserveVoucherForCheckout(tx, userId, {
          voucherId: single.id,
          checkoutIntentId: intent2!.id,
          paymentMode: "mock",
          originalPriceCents: 900,
          discountCents: 90,
          finalPriceCents: 810,
        }),
      ),
    ).rejects.toMatchObject({ status: 409 });

    await setup.db.transaction(async (tx) =>
      settleVoucherRedemption(tx, intent1!.id, "REDEEMED"),
    );

    const [row] = await setup.db
      .select()
      .from(voucherRedemptions)
      .where(eq(voucherRedemptions.checkoutIntentId, intent1!.id));
    expect(row?.status).toBe("REDEEMED");
  });

  it("B-1: rejects vouchers without dodoDiscountCode when payment mode is Dodo test/live", async () => {
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "test");
    try {
      await expect(
        previewVoucher(setup.db, userId, {
          code: PERMANENT_VOUCHER_CODE,
          kind: "subscription",
          itemCode: "starter",
        }),
      ).rejects.toMatchObject({ status: 422, code: "VOUCHER_UNAVAILABLE_FOR_PROVIDER" });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("B-18: isolates voucher quotas and firstPurchaseOnly across mock and test payment modes", async () => {
    const [buyer] = await setup.db
      .insert(user)
      .values({ name: "Mode Buyer", email: "voucher-mode@example.test", role: "user", emailVerified: true })
      .returning({ id: user.id });
    const firstOnly = await createAdminVoucher(
      setup.db,
      adminId,
      voucherInput.parse({
        code: "FIRSTONLY10",
        name: "First Purchase Only",
        discountType: "percentage",
        percentBps: 1000,
        maxTotalUses: 1,
        maxUsesPerUser: 1,
        firstPurchaseOnly: true,
        dodoDiscountCode: "DODO_FIRST10",
        active: true,
      }),
    );

    const [mockIntent] = await setup.db
      .insert(checkoutIntents)
      .values({
        ownerUserId: buyer!.id,
        paymentMode: "mock",
        kind: "subscription",
        code: "starter",
        key: "mode-mock-first",
        priceCents: 810,
        credits: 400,
        currency: "USD",
        voucherId: firstOnly.id,
        voucherCode: firstOnly.code,
        status: "REFUNDED",
        expiresAt: new Date(Date.now() + 30 * 60_000),
      })
      .returning({ id: checkoutIntents.id });
    await setup.db.insert(voucherRedemptions).values({
      voucherId: firstOnly.id,
      ownerUserId: buyer!.id,
      checkoutIntentId: mockIntent!.id,
      paymentMode: "mock",
      originalPriceCents: 900,
      discountCents: 90,
      finalPriceCents: 810,
      status: "REDEEMED",
    });

    // In mock mode, REFUNDED intent counts as prior purchase -> blocked
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");
    try {
      await expect(
        previewVoucher(setup.db, buyer!.id, { code: "FIRSTONLY10", kind: "subscription", itemCode: "starter" }),
      ).rejects.toMatchObject({ status: 422, code: "VOUCHER_NOT_APPLICABLE" });
    } finally {
      vi.unstubAllEnvs();
    }

    // In test mode, quota & firstPurchaseOnly are isolated -> allowed
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "test");
    try {
      const preview = await previewVoucher(setup.db, buyer!.id, {
        code: "FIRSTONLY10",
        kind: "subscription",
        itemCode: "starter",
      });
      expect(preview.finalPriceCents).toBe(1169);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("B-21: allows disabling low-margin vouchers and returns 409 on duplicate code rename", async () => {
    const lowMargin = await createAdminVoucher(
      setup.db,
      adminId,
      voucherInput.parse({
        code: "LOWMARGIN80",
        name: "Low Margin Promo",
        discountType: "percentage",
        percentBps: 8000,
        appliesTo: "all",
        active: true,
        confirmLowMargin: true,
      }),
    );

    // Editing only dodoDiscountCode on an active low-margin voucher must succeed without confirmLowMargin
    const dodoUpdated = await updateAdminVoucher(setup.db, adminId, lowMargin.id, { dodoDiscountCode: "DODO80" });
    expect(dodoUpdated.dodoDiscountCode).toBe("DODO80");
    expect(dodoUpdated.active).toBe(true);

    const disabled = await updateAdminVoucher(setup.db, adminId, lowMargin.id, { active: false });
    expect(disabled.active).toBe(false);

    await expect(
      updateAdminVoucher(setup.db, adminId, lowMargin.id, { code: PERMANENT_VOUCHER_CODE }),
    ).rejects.toMatchObject({ status: 409, code: "VOUCHER_CODE_EXISTS" });
  });

  it("BUG-035 & BUG-036: re-enables inactive custom DB top-up pack without overwriting custom fields and resolves DB margin", async () => {
    const updated = await updateAdminTopUpPack(setup.db, adminId, "small", {
      name: "Custom Small Pack",
      credits: 120,
      priceCents: 999,
      dodoProductIdTest: "pdt_custom_small_test",
      active: false,
    });
    expect(updated.active).toBe(false);
    expect(updated.credits).toBe(120);

    // Public list excludes inactive; includeInactive returns it
    expect((await listTopUpPacks(setup.db)).some((p) => p.code === "small")).toBe(false);
    expect((await listTopUpPacks(setup.db, { includeInactive: true })).some((p) => p.code === "small")).toBe(true);
    await expect(resolveTopUpPack(setup.db, "small")).rejects.toMatchObject({ status: 404 });

    // Re-enabling must preserve custom name, credits, priceCents, and dodoProductIdTest
    const reenabled = await updateAdminTopUpPack(setup.db, adminId, "small", { active: true });
    expect(reenabled.active).toBe(true);
    expect(reenabled.name).toBe("Custom Small Pack");
    expect(reenabled.credits).toBe(120);
    expect(reenabled.priceCents).toBe(999);
    expect(reenabled.dodoProductIdTest).toBe("pdt_custom_small_test");
  });

  it("IT1-12: lazily releases expired voucher reservations using injected now and allows free-plan voucher updates", async () => {
    const [secondUser] = await setup.db
      .insert(user)
      .values({ name: "Voucher Buyer 2", email: "voucher-buyer-2@example.test", role: "user", emailVerified: true })
      .returning({ id: user.id });
    const t0 = new Date(Date.now() + 60 * 60_000);
    const tExpire = new Date(t0.getTime() + 16 * 60_000);
    const tRedeem = new Date(t0.getTime() + 20 * 60_000);

    const single = await createAdminVoucher(
      setup.db,
      adminId,
      voucherInput.parse({
        code: "CLOCKTEST1",
        name: "Clock Test Single",
        discountType: "percentage",
        percentBps: 500,
        maxTotalUses: 1,
        appliesTo: "subscription",
        active: true,
      }),
    );

    const [expiredIntent] = await setup.db
      .insert(checkoutIntents)
      .values({
        ownerUserId: userId,
        paymentMode: "mock",
        kind: "subscription",
        code: "starter",
        key: "clock-expired-intent",
        priceCents: 1234,
        credits: 800,
        currency: "USD",
        voucherId: single.id,
        voucherCode: single.code,
        originalPriceCents: 1299,
        discountCents: 65,
        status: "PENDING",
        expiresAt: tExpire,
      })
      .returning({ id: checkoutIntents.id });

    await setup.db.transaction((tx) =>
      reserveVoucherForCheckout(tx, userId, {
        voucherId: single.id,
        checkoutIntentId: expiredIntent!.id,
        paymentMode: "mock",
        originalPriceCents: 1299,
        discountCents: 65,
        finalPriceCents: 1234,
        now: t0,
      }),
    );

    const [newIntent] = await setup.db
      .insert(checkoutIntents)
      .values({
        ownerUserId: secondUser!.id,
        paymentMode: "mock",
        kind: "subscription",
        code: "starter",
        key: "clock-new-intent",
        priceCents: 1234,
        credits: 800,
        currency: "USD",
        voucherId: single.id,
        voucherCode: single.code,
        originalPriceCents: 1299,
        discountCents: 65,
        status: "PENDING",
        expiresAt: new Date(tRedeem.getTime() + 15 * 60_000),
      })
      .returning({ id: checkoutIntents.id });

    // Even though DB wall clock NOW() is BEFORE tExpire, injected now (tRedeem > tExpire) releases the old reservation.
    await setup.db.transaction((tx) =>
      reserveVoucherForCheckout(tx, secondUser!.id, {
        voucherId: single.id,
        checkoutIntentId: newIntent!.id,
        paymentMode: "mock",
        originalPriceCents: 1299,
        discountCents: 65,
        finalPriceCents: 1234,
        now: tRedeem,
      }),
    );

    const [oldRedemption] = await setup.db
      .select()
      .from(voucherRedemptions)
      .where(eq(voucherRedemptions.checkoutIntentId, expiredIntent!.id));
    expect(oldRedemption?.status).toBe("RELEASED");

    // Free-plan voucher update must bypass unsafe-margin block when isFreePlanVoucher is true
    const freeVoucher = await createAdminVoucher(
      setup.db,
      adminId,
      voucherInput.parse({
        code: "FREEPLANIT12",
        name: "Free Plan Launch",
        discountType: "percentage",
        percentBps: 10_000,
        appliesTo: "subscription",
        isFreePlanVoucher: true,
        active: true,
      }),
    );
    const updatedFree = await updateAdminVoucher(setup.db, adminId, freeVoucher.id, {
      allowedPlanCodes: ["starter"],
    });
    expect(updatedFree.allowedPlanCodes).toEqual(["starter"]);
  });
});
