import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  creditTopupPacks,
  providerApiKeys,
  storedImages,
  storyTimelines,
  user,
  userOnboardingResponses,
} from "@/db/schema";
import { getAdminAnalytics } from "@/modules/admin/analytics";
import { createCheckout, simulateCheckout } from "@/modules/billing/service";
import { topUps } from "@/modules/billing/contracts";
import {
  createAdminVoucher,
  listVoucherRedemptionLogs,
} from "@/modules/billing/vouchers";
import { expireAndReadCredit, grantCredit } from "@/modules/credit/ledger";
import {
  createCreditResetSchedule,
  executeCreditResetSchedule,
} from "@/modules/credit/reset-scheduler";
import {
  addProviderKey,
  checkElevenLabsKeyCredits,
  executeWithProviderKey,
  listProviderKeys,
  ProviderApiError,
} from "@/modules/generation/providers/key-pool";
import {
  readPublicPortfolioMedia,
  savePortfolioEntry,
  savePortfolioProfile,
} from "@/modules/portfolio/service";
import { createRenderJob } from "@/modules/render/service";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { generateUniverseTrailer } from "@/modules/trailer/service";
import { fixture, grantPlan, startTestDatabase } from "./database";

const state = vi.hoisted(() => ({
  db: null as Database | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("Growth v2 & ElevenLabs Platform Integration", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let adminId: string;

  beforeAll(async () => {
    vi.stubEnv("SECRETS_ENCRYPTION_KEY", "integration-test-encryption-secret-32chars!");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");
    setup = await startTestDatabase();
    state.db = setup.db;

    const [admin] = await setup.db
      .insert(user)
      .values({
        name: "Growth Admin",
        email: `growth-admin-${randomUUID()}@example.test`,
        emailVerified: true,
        role: "admin",
      })
      .returning({ id: user.id });
    adminId = admin!.id;

    // Seed dynamic credit_topup_packs for test DB
    await setup.db
      .insert(creditTopupPacks)
      .values(
        Object.entries(topUps).map(([code, pack], idx) => ({
          code,
          name: pack.name,
          credits: pack.credits,
          priceCents: pack.priceCents,
          currency: "USD",
          active: true,
          sortOrder: (idx + 1) * 10,
        })),
      )
      .onConflictDoNothing();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    state.db = null;
    await setup?.close();
  });

  it("enforces sticky-until-error ElevenLabs key failover with zero standby pings and manual on-demand credit checks", async () => {
    const db = setup.db;
    const keyA = await addProviderKey(db, adminId, "elevenlabs", {
      label: "Key A Primary",
      secret: "sk_el_primary_aaaaaaaaaaaaaaaa",
      priority: 1,
      enabled: true,
      makeActive: true,
    });
    const keyB = await addProviderKey(db, adminId, "elevenlabs", {
      label: "Key B Standby",
      secret: "sk_el_standby_bbbbbbbbbbbbbbbb",
      priority: 2,
      enabled: true,
    });
    const keyC = await addProviderKey(db, adminId, "elevenlabs", {
      label: "Key C Reserve",
      secret: "sk_el_reserve_cccccccccccccccc",
      priority: 3,
      enabled: true,
    });

    // 1. Three consecutive healthy calls MUST stick strictly to Key A (no round-robin, no pings to B/C)
    const usedKeys: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const res = await executeWithProviderKey(db, "elevenlabs", async ({ secret: apiKey }) => {
        usedKeys.push(apiKey);
        return `ok-${i}`;
      });
      expect(res.keyId).toBe(keyA.id);
    }
    expect(usedKeys).toEqual([
      "sk_el_primary_aaaaaaaaaaaaaaaa",
      "sk_el_primary_aaaaaaaaaaaaaaaa",
      "sk_el_primary_aaaaaaaaaaaaaaaa",
    ]);

    const rowsAfterHealthy = await listProviderKeys(db, "elevenlabs");
    const rowB = rowsAfterHealthy.find((k) => k.id === keyB.id)!;
    const rowC = rowsAfterHealthy.find((k) => k.id === keyC.id)!;
    expect(rowB.lastUsedAt).toBeNull();
    expect(rowC.lastUsedAt).toBeNull();

    // 2. When Key A hits HTTP 429, failover rotates atomically to Key B and sticks there!
    const failoverCalls: string[] = [];
    const failoverRes = await executeWithProviderKey(db, "elevenlabs", async ({ secret: apiKey }) => {
      failoverCalls.push(apiKey);
      if (apiKey === "sk_el_primary_aaaaaaaaaaaaaaaa") {
        throw new ProviderApiError({
          provider: "elevenlabs",
          message: "Quota exceeded",
          status: 429,
          code: "ELEVENLABS_RATE_LIMIT",
          category: "RATE_LIMIT",
          shouldFailover: true,
        });
      }
      return "recovered-on-b";
    });
    expect(failoverRes.result).toBe("recovered-on-b");
    expect(failoverRes.keyId).toBe(keyB.id);
    expect(failoverCalls).toEqual([
      "sk_el_primary_aaaaaaaaaaaaaaaa",
      "sk_el_standby_bbbbbbbbbbbbbbbb",
    ]);

    // Next healthy call stays pinned to Key B (NOT back to A, NOT to C)
    const afterFailover = await executeWithProviderKey(db, "elevenlabs", async ({ secret: apiKey }) => apiKey);
    expect(afterFailover.keyId).toBe(keyB.id);
    expect(afterFailover.result).toBe("sk_el_standby_bbbbbbbbbbbbbbbb");

    // 3. On-demand manual credit check calls ONLY GET /v1/user/subscription for Key B
    const fetchCalls: Array<{ url: string; apiKey: string | null }> = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const headers = new Headers(init?.headers);
      fetchCalls.push({ url, apiKey: headers.get("xi-api-key") });
      return new Response(
        JSON.stringify({
          tier: "creator",
          character_count: 15_000,
          character_limit: 100_000,
          next_character_count_reset_unix: 1_800_000_000,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    try {
      const checked = await checkElevenLabsKeyCredits(db, adminId, keyB.id);
      expect(checked.ok).toBe(true);
      expect(fetchCalls).toHaveLength(1);
      expect(fetchCalls[0]!.url).toContain("/v1/user/subscription");
      expect(fetchCalls[0]!.apiKey).toBe("sk_el_standby_bbbbbbbbbbbbbbbb");
      expect(checked.key.cachedRemainingCredits).toBe(85_000);
      expect(checked.key.cachedCreditLimit).toBe(100_000);
      expect(checked.key.cachedTier).toBe("creator");
    } finally {
      fetchSpy.mockRestore();
    }

    // Verify raw encrypted column never contains plaintext key
    const [rawRow] = await db.select().from(providerApiKeys).where(eq(providerApiKeys.id, keyB.id));
    expect(rawRow!.encryptedKey).not.toContain("sk_el_standby_bbbbbbbbbbbbbbbb");
  });

  it("enforces max distinct user voucher claims, unlimited vouchers, $0 free plan mandatory payment method, and claim logs", async () => {
    const db = setup.db;

    // Voucher limited to 2 distinct users (maxTotalUses: 2, maxUsesPerUser: 1)
    const cappedVoucher = await createAdminVoucher(db, adminId, {
      code: "LIMITED2",
      name: "First 2 Creators 10% Off",
      description: "Test max distinct users",
      discountType: "percentage",
      percentBps: 1000,
      minPurchaseCents: 0,
      appliesTo: "subscription",
      maxTotalUses: 2,
      maxUsesPerUser: 1,
      firstPurchaseOnly: false,
      isFreePlanVoucher: false,
      isPublicPromo: false,
      active: true,
      autoSyncDodo: false,
    });

    const u1 = await fixture(db);
    const u2 = await fixture(db);
    const u3 = await fixture(db);

    const intent1 = await createCheckout(
      db,
      u1.account.id,
      { kind: "subscription", code: "starter", interval: "month", voucherCode: "LIMITED2" },
      `k1-${randomUUID()}`,
    );
    await simulateCheckout(db, u1.account.id, intent1.id, "confirm");

    // Same user trying again on a topup must fail (voucher appliesTo subscription or per-user limit)
    await expect(
      createCheckout(
        db,
        u1.account.id,
        { kind: "topup", code: "small", voucherCode: "LIMITED2" },
        `k1b-${randomUUID()}`,
      ),
    ).rejects.toMatchObject({ status: 422 });

    // Second distinct user succeeds
    const intent2 = await createCheckout(
      db,
      u2.account.id,
      { kind: "subscription", code: "starter", interval: "month", voucherCode: "LIMITED2" },
      `k2-${randomUUID()}`,
    );
    await simulateCheckout(db, u2.account.id, intent2.id, "confirm");

    // Third distinct user hits maxTotalUses = 2
    await expect(
      createCheckout(
        db,
        u3.account.id,
        { kind: "subscription", code: "starter", interval: "month", voucherCode: "LIMITED2" },
        `k3-${randomUUID()}`,
      ),
    ).rejects.toMatchObject({ status: 422, code: "VOUCHER_USAGE_EXCEEDED" });

    // Unlimited + 100% Free Plan voucher ($0 subtotal + mandatory payment method confirmation!)
    const freeVoucher = await createAdminVoucher(db, adminId, {
      code: "FREEPLAN100",
      name: "100% Free First Month Creator",
      description: "Zero subtotal & zero tax, card required for auto-renew",
      discountType: "percentage",
      percentBps: 10_000,
      minPurchaseCents: 0,
      appliesTo: "subscription",
      allowedPlanCodes: ["creator"],
      maxTotalUses: null,
      maxUsesPerUser: 1,
      recurringCycles: 1,
      firstPurchaseOnly: false,
      isFreePlanVoucher: true,
      isPublicPromo: false,
      active: true,
      autoSyncDodo: false,
      confirmLowMargin: true,
    });
    expect(freeVoucher.isFreePlanVoucher).toBe(true);

    const intentFree = await createCheckout(
      db,
      u3.account.id,
      { kind: "subscription", code: "creator", interval: "month", voucherCode: "FREEPLAN100" },
      `kfree-${randomUUID()}`,
    );
    expect(intentFree.priceCents).toBe(0);
    expect(intentFree.discountCents).toBe(2999);

    // Must REJECT $0 subscription activation if payment method is not confirmed!
    await expect(
      simulateCheckout(db, u3.account.id, intentFree.id, "confirm", new Date(), {
        paymentMethodConfirmed: false,
      }),
    ).rejects.toMatchObject({ status: 422, code: "PAYMENT_METHOD_REQUIRED" });

    // With paymentMethodConfirmed: true -> activates Creator subscription cleanly!
    const confirmedFree = await simulateCheckout(db, u3.account.id, intentFree.id, "confirm", new Date(), {
      paymentMethodConfirmed: true,
    });
    expect(confirmedFree.status).toBe("PAID");

    // Voucher Claim Logs expose user, voucher code, discount, and status
    const logs = await listVoucherRedemptionLogs(db, { voucherCode: cappedVoucher.code });
    expect(logs).toHaveLength(2);
    expect(logs.every((row) => row.voucherCode === "LIMITED2" && row.status === "REDEEMED")).toBe(true);
    expect(logs.map((r) => r.userEmail).sort()).toEqual([u1.account.email, u2.account.email].sort());
  });

  it("allows Explorer (Free) users to purchase Top-Ups and replenishes ONLY plan-bucket credits on scheduled bonus resets", async () => {
    const db = setup.db;
    const explorerUser = await fixture(db);
    const creatorUser = await fixture(db);
    await grantPlan(db, creatorUser.account.id, "creator");

    // Explorer purchases Starter Boost Top-Up Pack ("small": 300 cr for $9.99) — allowed for ALL plans!
    const topupIntent = await createCheckout(
      db,
      explorerUser.account.id,
      { kind: "topup", code: "small" },
      `exp-topup-${randomUUID()}`,
    );
    expect(topupIntent.priceCents).toBe(999);
    expect(topupIntent.credits).toBe(300);
    await simulateCheckout(db, explorerUser.account.id, topupIntent.id, "confirm");

    // Give Explorer 10 remaining WELCOME credits, and Creator 200 SUBSCRIPTION + 300 TOPUP credits
    await db.transaction(async (tx) => {
      await grantCredit(tx, explorerUser.account.id, "WELCOME", `wel-${randomUUID()}`, 10, null, "mock");
      await grantCredit(tx, creatorUser.account.id, "SUBSCRIPTION", `sub-${randomUUID()}`, 200, null, "mock");
      await grantCredit(tx, creatorUser.account.id, "TOPUP", `top-${randomUUID()}`, 300, null, "mock");
    });

    const schedule = await createCreditResetSchedule(db, adminId, {
      name: "Monthly Bonus Top-Off",
      description: "Replenish plan quota back to 100%",
      scheduleType: "once",
      runAtJakarta: "2026-12-31T00:00",
      hourJakarta: 0,
      minuteJakarta: 0,
      targetPlanCodes: ["explorer", "creator"],
      expiryDays: 30,
      sendEmailNotice: false,
      active: true,
    });

    const runKey = `test-run-${randomUUID()}`;
    const firstResult = await executeCreditResetSchedule(db, schedule.id, {
      triggeredBy: adminId,
      runKeyOverride: runKey,
    });
    expect(firstResult.duplicate).toBe(false);
    expect(firstResult.run?.status).toBe("COMPLETED");
    expect(firstResult.run?.replenishedUsers).toBeGreaterThanOrEqual(2);

    // Explorer: had 10 WELCOME + 300 TOPUP -> replenished +20 BONUS_RESET -> total 330 (30 plan + 300 topup!)
    const expBal = await db.transaction((tx) => expireAndReadCredit(tx, explorerUser.account.id, new Date()));
    expect(expBal.available).toBe(330);

    // Creator: had 200 SUBSCRIPTION + 300 TOPUP -> replenished +1200 BONUS_RESET -> total 1700 (1400 plan + 300 topup!)
    const creatorBal = await db.transaction((tx) => expireAndReadCredit(tx, creatorUser.account.id, new Date()));
    expect(creatorBal.available).toBe(1700);

    // Re-running with identical runKey is strictly idempotent (zero duplicate grants!)
    const secondResult = await executeCreditResetSchedule(db, schedule.id, {
      triggeredBy: adminId,
      runKeyOverride: runKey,
    });
    expect(secondResult.duplicate).toBe(true);
    expect(secondResult.run?.id).toBe(firstResult.run?.id);
    const expBalAfter = await db.transaction((tx) => expireAndReadCredit(tx, explorerUser.account.id, new Date()));
    expect(expBalAfter.available).toBe(330);
  });

  it("generates Higgsfield trailers, allows unlimited-duration Explorer MP4 exports (720p watermarked), enforces opt-in portfolio media privacy, and runs admin analytics", async () => {
    const db = setup.db;
    const { account, project } = await fixture(db);

    // Insert 3 private assets in the universe: A (cover), B (gallery), C (unpublished private)
    const [assetA, assetB, assetC] = await db
      .insert(storedImages)
      .values([
        {
          ownerUserId: account.id,
          universeId: project.id,
          assetType: "image",
          originalName: "cover.png",
          mime: "image/png",
          bytes: 2048,
          sha256: "a".repeat(64),
          width: 1280,
          height: 720,
          readyAt: new Date(),
          approvedAt: new Date(),
        },
        {
          ownerUserId: account.id,
          universeId: project.id,
          assetType: "image",
          originalName: "gallery.png",
          mime: "image/png",
          bytes: 2048,
          sha256: "b".repeat(64),
          width: 1280,
          height: 720,
          readyAt: new Date(),
          approvedAt: new Date(),
        },
        {
          ownerUserId: account.id,
          universeId: project.id,
          assetType: "image",
          originalName: "secret-private.png",
          mime: "image/png",
          bytes: 2048,
          sha256: "c".repeat(64),
          width: 1280,
          height: 720,
          readyAt: new Date(),
          approvedAt: new Date(),
        },
      ])
      .returning({ id: storedImages.id });

    // 1. Higgsfield-style trailer generation creates story + fast-cut shots + playable timeline
    const trailerRes = await generateUniverseTrailer(account.id, project.id, {
      preset: "higgsfield_hype",
      mode: "remix_existing",
      aspectRatio: "9:16",
      targetDurationSec: 15,
      autoMode: false,
      includeKineticTitles: true,
      tagline: "UNLEASH THE WORLD",
      ctaText: "WATCH NOW",
      language: "en",
    });
    expect(trailerRes.beatCount).toBeGreaterThanOrEqual(8);
    expect(trailerRes.remixedVisualCount).toBe(3);

    // 2. Build a 180-second (3-minute) portrait 9:16 timeline on Explorer (Free!) and submit render job -> SUCCEEDS (no 30s limit!)
    const longComp = { ...emptyComposition(), aspectRatio: "9:16" as const };
    for (let i = 0; i < 18; i += 1) {
      longComp.clips.push(createClip("V1", i * 10_000, 10_000, assetA!.id, ""));
    }
    await db
      .update(storyTimelines)
      .set({ composition: longComp, revision: 2 })
      .where(eq(storyTimelines.storyId, trailerRes.storyId));

    const explorerRender = await createRenderJob(
      db,
      account.id,
      {
        schemaVersion: 2,
        universeId: project.id,
        storyId: trailerRes.storyId,
        revision: 2,
        height: 720,
        range: { startMs: 0, endMs: 180_000 },
      },
      `long-render-${randomUUID()}`,
    );
    expect(explorerRender.status).toBe("QUEUED");
    expect(explorerRender.watermark).toBe(true);
    expect(explorerRender.height).toBe(720); // BUG-039: qualityHeight tier (portrait 9:16 exports 720x1280)

    // 3. Opt-in public portfolio media sharing allows A & B, blocks unpublished C!
    const slug = `creator-${randomUUID().slice(0, 8)}`;
    await savePortfolioProfile(account.id, {
      slug,
      displayName: "Kisalora Director",
      bio: "Original sci-fi worlds",
      isPublic: true,
    });
    const savedEntry = await savePortfolioEntry(account.id, project.id, {
      title: "Emerald Rift Trailer",
      preview: "A fast-paced commercial showcase.",
      published: true,
      coverAssetId: assetA!.id,
      showcaseVideoAssetId: null,
      galleryAssetIds: [assetB!.id],
      category: "trailer",
      tags: ["sci-fi", "trailer"],
    });

    const allowedCover = await readPublicPortfolioMedia(slug, savedEntry.slug, assetA!.id);
    const allowedGallery = await readPublicPortfolioMedia(slug, savedEntry.slug, assetB!.id);
    const blockedPrivate = await readPublicPortfolioMedia(slug, savedEntry.slug, assetC!.id);
    expect(allowedCover?.id).toBe(assetA!.id);
    expect(allowedGallery?.id).toBe(assetB!.id);
    expect(blockedPrivate).toBeNull();

    // 4. Onboarding survey persistence + Advanced Admin Analytics query runs cleanly with real SQL
    await db.insert(userOnboardingResponses).values({
      userId: account.id,
      discoverySource: "youtube",
      discoveryDetail: "Creator breakdown video",
      creatorRole: "filmmaker",
      experienceLevel: "intermediate",
      primaryGoal: "short_video",
      primaryFormat: "vertical_shorts",
      teamSize: "solo",
      uiLocale: "en",
      storyLanguage: "en",
      starterAction: "sample",
    });

    const report = await getAdminAnalytics("30d");
    expect(report.kpis.totalUsers).toBeGreaterThanOrEqual(4);
    expect(report.discoverySources.some((d) => d.source === "youtube" && d.count >= 1)).toBe(true);
    expect(report.engagement.trailersGenerated).toBeGreaterThanOrEqual(1);
    expect(report.engagement.publishedPortfolios).toBeGreaterThanOrEqual(1);
    expect(report.engagement.elevenlabsKeysTotal).toBeGreaterThanOrEqual(3);
  });
});
