import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import yazl from "yazl";
import type { Database } from "@/db/connect";
import {
  billingReviews,
  characters,
  characterVersions,
  generationJobs,
  generationQuotes,
  mockSubscriptions,
  projectTemplates,
  scenes,
  shots,
  storedImages,
  stories,
  universes,
  user,
} from "@/db/schema";
import { commitAssetBuffer } from "@/modules/asset/storage";
import { expireAndReadCredit, grantCredit, reserveCredits, settleCredits } from "@/modules/credit/ledger";
import { createCreditResetSchedule, executeCreditResetSchedule } from "@/modules/credit/reset-scheduler";
import { importPortableProjectZip } from "@/modules/export/import-portable";
import {
  deleteMarketplaceListing,
  listMarketplaceListings,
  listPendingMarketplaceModerationPage,
  moderateMarketplaceListing,
  publishMarketplaceListing,
  purchaseMarketplaceListing,
} from "@/modules/marketplace/service";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { analyzeShotVisualConsistency } from "@/modules/story/visual-consistency";
import {
  acceptTeamInvitation,
  assignUniverseToTeam,
  createTeam,
  inviteTeamMember,
  removeTeamMember,
} from "@/modules/teams/service";
import { createUniverse, getUniverse } from "@/modules/universe/service";
import { createGlobalTemplate, deletePersonalTemplate, saveUniverseAsTemplate } from "@/modules/universe/templates";
import { fixture, grantPlan, startTestDatabase } from "./database";

function buildPortableZipBuffer(manifest: Record<string, unknown>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.from(JSON.stringify(manifest), "utf8"), "manifest.json");
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.end();
  });
}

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

describe("Phase 4 Integration: Marketplace, Visual Consistency & Team Workspaces", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterAll(async () => {
    await setup.close();
  });

  it("runs Creator Marketplace publish -> admin approve -> paid purchase 80/20 split -> template instantiation", async () => {
    const [admin] = await setup.db
      .insert(user)
      .values({ name: "Mod Admin", email: `mod-${randomUUID()}@example.test`, emailVerified: true, role: "admin" })
      .returning();
    const seller = await fixture(setup.db);
    const buyer = await fixture(setup.db);
    await grantPlan(setup.db, buyer.account.id, "creator");

    // Give buyer 30 welcome credits ONLY first -> must NOT allow paying for marketplace listing!
    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, buyer.account.id, "WELCOME", `mkt-welcome-${buyer.account.id}`, 100, null, "mock");
    });

    const [personalTpl] = await setup.db
      .insert(projectTemplates)
      .values({
        ownerUserId: seller.account.id,
        scope: "personal",
        name: "Emerald Noir Pack",
        description: "Reusable fantasy detective starter",
        genre: "Fantasy",
        projectLanguage: "en",
        category: "starter",
        published: true,
        snapshot: {
          schemaVersion: 1,
          coverAssetId: null,
          assets: [],
          characters: [],
          characterRelationships: [],
          locations: [],
          locationConnections: [],
          worldRecords: [],
          stories: [],
        },
        stats: {
          characters: 0,
          relationships: 0,
          locations: 0,
          worldRecords: 0,
          stories: 0,
          assets: 0,
          totalBytes: 0,
        },
      })
      .returning();

    const listing = await publishMarketplaceListing(seller.account.id, {
      templateId: personalTpl!.id,
      title: "Emerald Noir Starter Pack",
      summary: "Complete lighting and story kit",
      category: "starter",
      priceCredits: 100,
    });
    expect(listing.status).toBe("PENDING_REVIEW");
    expect(await listMarketplaceListings()).toHaveLength(0);

    await moderateMarketplaceListing(admin!.id, listing.id, {
      decision: "approve",
      note: "Original content verified.",
    });
    expect(await listMarketplaceListings()).toHaveLength(1);

    // Self-purchase blocked
    await expect(
      purchaseMarketplaceListing(seller.account.id, listing.id, `self-${randomUUID()}`),
    ).rejects.toMatchObject({ status: 409, code: "SELF_PURCHASE_FORBIDDEN" });

    // Buyer with only WELCOME credits blocked (anti-abuse!)
    await expect(
      purchaseMarketplaceListing(buyer.account.id, listing.id, `welcome-only-${randomUUID()}`),
    ).rejects.toMatchObject({ status: 403, code: "INSUFFICIENT_CREDITS" });

    // Grant paid subscription credits to buyer -> purchase succeeds with 80/20 split!
    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, buyer.account.id, "SUBSCRIPTION", `mkt-paid-${buyer.account.id}`, 150, null, "mock");
    });

    const buyKey = `buy-${randomUUID()}`;
    const result = await purchaseMarketplaceListing(buyer.account.id, listing.id, buyKey);
    expect(result.duplicate).toBe(false);
    expect(result.purchase.sellerPayoutCredits).toBe(80);
    expect(result.purchase.platformFeeCredits).toBe(20);

    // Idempotent retry does not double-charge
    const retry = await purchaseMarketplaceListing(buyer.account.id, listing.id, buyKey);
    expect(retry.duplicate).toBe(true);

    // Verify seller received 80 credits and buyer spent 100 paid credits (leaving 100 welcome + 50 paid = 150)
    await setup.db.transaction(async (tx) => {
      const sellerBal = await expireAndReadCredit(tx, seller.account.id, new Date());
      const buyerBal = await expireAndReadCredit(tx, buyer.account.id, new Date());
      expect(sellerBal.available).toBe(80);
      expect(buyerBal.available).toBe(150);
    });

    // Buyer can now instantiate the purchased personal template into a brand new universe!
    const createdUniverse = await createUniverse(buyer.account.id, {
      name: "My Noir World",
      description: "",
      genre: "Fantasy",
      projectLanguage: "en",
      template: "blank",
      templateId: personalTpl!.id,
    });
    expect(createdUniverse.name).toBe("My Noir World");

    // H3: Seller cannot hard-delete a listing or personal template once buyers have purchased it
    await expect(deleteMarketplaceListing(seller.account.id, listing.id)).rejects.toMatchObject({
      status: 409,
      code: "LISTING_HAS_PURCHASES",
    });
    await expect(deletePersonalTemplate(seller.account.id, personalTpl!.id)).rejects.toMatchObject({
      status: 409,
      code: "TEMPLATE_HAS_MARKETPLACE_PURCHASES",
    });

    // M2: Account with an open billing review cannot purchase marketplace listings
    const frozenBuyer = await fixture(setup.db);
    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, frozenBuyer.account.id, "SUBSCRIPTION", `mkt-frozen-${frozenBuyer.account.id}`, 150, null, "mock");
    });
    await setup.db.insert(billingReviews).values({
      ownerUserId: frozenBuyer.account.id,
      providerPaymentId: `pay-frozen-${randomUUID()}`,
      paymentMode: "mock",
      reasonCode: "DISPUTE_OPENED",
    });
    await expect(
      purchaseMarketplaceListing(frozenBuyer.account.id, listing.id, `frozen-${randomUUID()}`),
    ).rejects.toMatchObject({ status: 403, code: "BILLING_REVIEW" });

    // Buyer with only BONUS_RESET credits is also blocked from marketplace purchases
    const bonusOnlyBuyer = await fixture(setup.db);
    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, bonusOnlyBuyer.account.id, "BONUS_RESET", `mkt-bonus-${bonusOnlyBuyer.account.id}`, 500, null, "mock");
    });
    await expect(
      purchaseMarketplaceListing(bonusOnlyBuyer.account.id, listing.id, `bonus-only-${randomUUID()}`),
    ).rejects.toMatchObject({ status: 403, code: "INSUFFICIENT_CREDITS" });
  });

  it("preserves earned MARKETPLACE credits across Starter monthly expiry, renewal, bonus resets, and purchased-only video reservations", async () => {
    const [admin] = await setup.db
      .insert(user)
      .values({ name: "Reset Admin", email: `reset-admin-${randomUUID()}@example.test`, emailVerified: true, role: "admin" })
      .returning();
    const creator = await fixture(setup.db);
    const now = new Date();
    const month1Start = now;
    const month1End = new Date(now.getTime() + 30 * 86_400_000);
    const month2Mid = new Date(now.getTime() + 40 * 86_400_000);
    const month2End = new Date(now.getTime() + 60 * 86_400_000);

    await grantPlan(setup.db, creator.account.id, "starter");
    await setup.db
      .update(mockSubscriptions)
      .set({ periodStart: month1Start, periodEnd: month2End })
      .where(eq(mockSubscriptions.ownerUserId, creator.account.id));

    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, creator.account.id, "SUBSCRIPTION", `starter-m1-${creator.account.id}`, 450, month1End, "mock");
      await grantCredit(tx, creator.account.id, "MARKETPLACE", `mkt-earned-${creator.account.id}`, 10_000, null, "mock");
    });

    const createJobRow = async () => {
      const [quote] = await setup.db
        .insert(generationQuotes)
        .values({
          ownerUserId: creator.account.id,
          universeId: creator.project.id,
          modelCode: "image-draft",
          modelVersion: 1,
          kind: "image",
          providerMode: "mock",
          prompt: "credit order test",
          credits: 100,
          estimatedStorageBytes: 1024,
          expiresAt: new Date(month2End.getTime() + 86_400_000),
        })
        .returning({ id: generationQuotes.id });
      const [job] = await setup.db
        .insert(generationJobs)
        .values({
          ownerUserId: creator.account.id,
          universeId: creator.project.id,
          quoteId: quote!.id,
          provider: "mock",
          modelCode: "image-draft",
          modelVersion: 1,
          idempotencyKey: `credit-test-${randomUUID()}`,
        })
        .returning({ id: generationJobs.id });
      return job!.id;
    };

    // Spending 100 credits in month 1 must consume SUBSCRIPTION before non-expiring MARKETPLACE
    const spendJob1 = await createJobRow();
    await setup.db.transaction(async (tx) => {
      await reserveCredits(tx, creator.account.id, spendJob1, 100, month1Start, false, false);
      await settleCredits(tx, creator.account.id, spendJob1, "COMMIT", month1Start);
      const bal = await expireAndReadCredit(tx, creator.account.id, month1Start);
      const subAvail = bal.grants.filter((g) => g.source === "SUBSCRIPTION").reduce((s, g) => s + g.available, 0);
      const mktAvail = bal.grants.filter((g) => g.source === "MARKETPLACE").reduce((s, g) => s + g.available, 0);
      expect(subAvail).toBe(350);
      expect(mktAvail).toBe(10_000);
      expect(bal.available).toBe(10_350);
    });

    // After month 1 expires, leftover 350 SUBSCRIPTION expires while 10,000 MARKETPLACE stays untouched
    await setup.db.transaction(async (tx) => {
      const expiredBal = await expireAndReadCredit(tx, creator.account.id, month2Mid);
      const mktAvail = expiredBal.grants.filter((g) => g.source === "MARKETPLACE").reduce((s, g) => s + g.available, 0);
      expect(mktAvail).toBe(10_000);
      expect(expiredBal.available).toBe(10_000);
    });

    // onlyPurchased filter accepts MARKETPLACE credits alongside TOPUP
    const videoJob = await createJobRow();
    await setup.db.transaction(async (tx) => {
      await reserveCredits(tx, creator.account.id, videoJob, 50, month2Mid, true, true);
      await settleCredits(tx, creator.account.id, videoJob, "RELEASE", month2Mid);
    });

    // Month 2 renewal adds +450 SUBSCRIPTION -> total 10,450; spending 200 leaves plan bucket at 250
    const spendJob2 = await createJobRow();
    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, creator.account.id, "SUBSCRIPTION", `starter-m2-${creator.account.id}`, 450, month2End, "mock");
      await reserveCredits(tx, creator.account.id, spendJob2, 200, month2Mid, false, false);
      await settleCredits(tx, creator.account.id, spendJob2, "COMMIT", month2Mid);
    });

    // Admin Scheduled Bonus Credit Reset tops up ONLY Starter's 450 plan bucket (+200) without touching 10,000 MARKETPLACE
    const schedule = await createCreditResetSchedule(
      setup.db,
      admin!.id,
      {
        name: "Starter Safety Check",
        description: "Verify marketplace credits survive bonus reset",
        scheduleType: "once",
        runAtJakarta: "2026-02-10T10:00",
        hourJakarta: 10,
        minuteJakarta: 0,
        targetPlanCodes: ["starter"],
        expiryDays: 30,
        sendEmailNotice: false,
        active: true,
      },
      month2Mid,
    );
    await executeCreditResetSchedule(setup.db, schedule.id, { triggeredBy: admin!.id, now: month2Mid });

    await setup.db.transaction(async (tx) => {
      const afterReset = await expireAndReadCredit(tx, creator.account.id, month2Mid);
      const mktAvail = afterReset.grants.filter((g) => g.source === "MARKETPLACE").reduce((s, g) => s + g.available, 0);
      expect(mktAvail).toBe(10_000);
      expect(afterReset.available).toBe(10_450);
    });
  });

  it("blocks reselling Kisalora Verdant starter, official global templates, and purchased marketplace templates across clones and portable ZIP imports, while exposing inspection previews to moderators", async () => {
    const [admin] = await setup.db
      .insert(user)
      .values({ name: "Catalog Admin", email: `catalog-admin-${randomUUID()}@example.test`, emailVerified: true, role: "admin" })
      .returning();
    const attacker = await fixture(setup.db);
    const originalSeller = await fixture(setup.db);
    await grantPlan(setup.db, attacker.account.id, "studio");
    await grantPlan(setup.db, originalSeller.account.id, "creator");

    // 1. Built-in Verdant starter -> save as personal template -> BLOCKED from marketplace
    const verdantUniverse = await createUniverse(attacker.account.id, {
      name: "My Verdant Copy",
      description: "",
      genre: "",
      projectLanguage: "en",
      template: "verdant",
    });
    const verdantPersonalTpl = await saveUniverseAsTemplate(attacker.account.id, {
      universeId: verdantUniverse.id,
      name: "Totally Original Fantasy Kit",
      description: "Disguised verdant clone",
      genre: "Fantasy",
      category: "starter",
      includeMedia: false,
    });
    expect(verdantPersonalTpl.sourceTemplateOrigin).toBe("verdant");
    await expect(
      publishMarketplaceListing(attacker.account.id, {
        templateId: verdantPersonalTpl.id,
        title: "Disguised Verdant Pack",
        summary: "Trying to resell built-in starter",
        category: "starter",
        priceCredits: 50,
      }),
    ).rejects.toMatchObject({ status: 403, code: "TEMPLATE_NOT_ORIGINAL" });

    // Multi-hop laundering: verdantPersonalTpl -> 2nd universe -> 2nd personal template -> STILL BLOCKED
    const secondHopUniverse = await createUniverse(attacker.account.id, {
      name: "Second Hop World",
      description: "",
      genre: "Fantasy",
      projectLanguage: "en",
      template: "blank",
      templateId: verdantPersonalTpl.id,
    });
    const secondHopTpl = await saveUniverseAsTemplate(attacker.account.id, {
      universeId: secondHopUniverse.id,
      name: "Laundered Second Hop",
      description: "",
      genre: "Fantasy",
      category: "starter",
      includeMedia: false,
    });
    expect(secondHopTpl.sourceTemplateOrigin).toBe("verdant");
    await expect(
      publishMarketplaceListing(attacker.account.id, {
        templateId: secondHopTpl.id,
        title: "Laundered Pack",
        summary: "Second hop attempt",
        category: "starter",
        priceCredits: 50,
      }),
    ).rejects.toMatchObject({ status: 403, code: "TEMPLATE_NOT_ORIGINAL" });

    // 2. Official Admin Global Template -> instantiate -> save as personal template -> BLOCKED
    const globalTpl = await createGlobalTemplate(admin!.id, {
      source: "custom",
      name: "Kisalora Official Sci-Fi Starter",
      description: "Official Kisalora template",
      genre: "Sci-Fi",
      projectLanguage: "en",
      category: "series",
      published: true,
      characters: [{ name: "Commander Nova", identity: "Starship captain", role: "Lead", archetype: "Hero" }],
      locations: [{ name: "Orbital Spire", description: "Docking ring" }],
      stories: [{ title: "Orbit Zero", synopsis: "Opening episode" }],
    });
    const fromGlobalUniverse = await createUniverse(attacker.account.id, {
      name: "Cloned Official Sci-Fi",
      description: "",
      genre: "Sci-Fi",
      projectLanguage: "en",
      template: "blank",
      templateId: globalTpl.id,
    });
    const fromGlobalPersonalTpl = await saveUniverseAsTemplate(attacker.account.id, {
      universeId: fromGlobalUniverse.id,
      name: "Resold Official Sci-Fi",
      description: "",
      genre: "Sci-Fi",
      category: "series",
      includeMedia: false,
    });
    expect(fromGlobalPersonalTpl.sourceTemplateOrigin).toBe("global_template");
    await expect(
      publishMarketplaceListing(attacker.account.id, {
        templateId: fromGlobalPersonalTpl.id,
        title: "Not Official Sci-Fi",
        summary: "Trying to sell global template",
        category: "series",
        priceCredits: 75,
      }),
    ).rejects.toMatchObject({ status: 403, code: "TEMPLATE_NOT_ORIGINAL" });

    // 3. Purchased Marketplace Template from another creator -> instantiate -> save as personal -> BLOCKED
    const originalUniverse = await createUniverse(originalSeller.account.id, {
      name: "Original Creator World",
      description: "Handcrafted original universe",
      genre: "Mystery",
      projectLanguage: "en",
      template: "blank",
    });
    await setup.db.insert(characters).values({ universeId: originalUniverse.id, name: "Detective Iris" });
    const irisBuf = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 28, g: 84, b: 56 } },
    })
      .png()
      .toBuffer();
    const sharedHash = "b".repeat(64);
    const irisAssetId = randomUUID();
    await setup.db.insert(storedImages).values({
      id: irisAssetId,
      ownerUserId: originalSeller.account.id,
      universeId: originalUniverse.id,
      assetType: "image",
      originalName: "iris-sheet.png",
      title: "Iris Master Sheet",
      mime: "image/png",
      bytes: irisBuf.length,
      sha256: sharedHash,
      width: 64,
      height: 64,
      readyAt: new Date(),
      approvedAt: new Date(),
    });
    await commitAssetBuffer(originalSeller.account.id, originalUniverse.id, "image", irisAssetId, irisBuf, "image/png");
    const originalTpl = await saveUniverseAsTemplate(originalSeller.account.id, {
      universeId: originalUniverse.id,
      name: "Original Mystery Pack",
      description: "Genuine creator pack",
      genre: "Mystery",
      category: "starter",
      includeMedia: true,
    });

    const originalListing = await publishMarketplaceListing(originalSeller.account.id, {
      templateId: originalTpl.id,
      title: "Original Mystery Kit",
      summary: "Handcrafted detective universe",
      category: "starter",
      priceCredits: 0,
    });

    // Verify Admin Moderation Queue includes full inspection preview & provenance metadata!
    const modPage = await listPendingMarketplaceModerationPage(1, true, 24);
    const modItem = modPage.items.find((row) => row.id === originalListing.id);
    expect(modItem).toBeDefined();
    expect(modItem?.templateId).toBe(originalTpl.id);
    expect(modItem?.sourceTemplateOrigin).toBe("original");
    expect(modItem?.stats.characters).toBe(1);
    expect(modItem?.preview.characters).toEqual(["Detective Iris"]);
    expect(modItem?.preview.assets).toHaveLength(1);

    await moderateMarketplaceListing(admin!.id, originalListing.id, { decision: "approve" });

    // Attacker unlocks the free listing -> instantiates -> saves as personal -> tries to resell -> BLOCKED
    await purchaseMarketplaceListing(attacker.account.id, originalListing.id, `unlock-free-${randomUUID()}`);
    const fromPurchasedUniverse = await createUniverse(attacker.account.id, {
      name: "Copied Mystery World",
      description: "",
      genre: "Mystery",
      projectLanguage: "en",
      template: "blank",
      templateId: originalTpl.id,
    });
    const fromPurchasedTpl = await saveUniverseAsTemplate(attacker.account.id, {
      universeId: fromPurchasedUniverse.id,
      name: "Stolen Mystery Pack",
      description: "",
      genre: "Mystery",
      category: "starter",
      includeMedia: false,
    });
    expect(fromPurchasedTpl.sourceTemplateOrigin).toBe("marketplace_template");
    await expect(
      publishMarketplaceListing(attacker.account.id, {
        templateId: fromPurchasedTpl.id,
        title: "Resold Mystery Kit",
        summary: "Trying to resell purchased marketplace pack",
        category: "starter",
        priceCredits: 200,
      }),
    ).rejects.toMatchObject({ status: 403, code: "TEMPLATE_NOT_ORIGINAL" });

    // 4. Portable ZIP laundering with stripped sourceTemplateOrigin (Verdant content signature) -> STILL BLOCKED
    const tamperedZip = await buildPortableZipBuffer({
      schemaVersion: 2,
      complete: true,
      project: {
        universe: { name: "Renamed Pack", description: "", genre: "Fantasy", projectLanguage: "en" },
        characters: [{ name: "Elara Vance" }, { name: "Bram Thornwood" }],
        locations: [{ name: "Mistwood Observatory" }],
        stories: [{ title: "The Verdant Archive" }],
      },
      assets: [],
    });
    const importedFromZip = await importPortableProjectZip(attacker.account.id, tamperedZip);
    const zipTpl = await saveUniverseAsTemplate(attacker.account.id, {
      universeId: importedFromZip.universe.id,
      name: "ZIP Laundered Verdant",
      description: "",
      genre: "Fantasy",
      category: "starter",
      includeMedia: false,
    });
    expect(zipTpl.sourceTemplateOrigin).toBe("verdant");
    await expect(
      publishMarketplaceListing(attacker.account.id, {
        templateId: zipTpl.id,
        title: "ZIP Disguised Verdant",
        summary: "",
        category: "starter",
        priceCredits: 40,
      }),
    ).rejects.toMatchObject({ status: 403, code: "TEMPLATE_NOT_ORIGINAL" });

    // 5. Defense-in-depth: even a legacy 'original' personal template reusing another seller's marketplace asset sha256 is BLOCKED
    const [tamperedAssetTpl] = await setup.db
      .insert(projectTemplates)
      .values({
        ownerUserId: attacker.account.id,
        scope: "personal",
        sourceTemplateOrigin: "original",
        name: "Asset Reupload Pack",
        description: "",
        genre: "Mystery",
        projectLanguage: "en",
        category: "starter",
        published: true,
        snapshot: {
          schemaVersion: 1,
          coverAssetId: null,
          assets: [
            {
              id: randomUUID(),
              assetType: "image",
              originalName: "renamed.png",
              title: "Renamed Sheet",
              tags: [],
              folder: "References",
              parentAssetId: null,
              originPrompt: "",
              originProvider: "upload",
              mime: "image/png",
              bytes: 2048,
              sha256: sharedHash,
              width: 64,
              height: 64,
              durationMs: null,
              approved: true,
            },
          ],
          characters: [],
          characterRelationships: [],
          locations: [],
          locationConnections: [],
          worldRecords: [],
          stories: [],
        },
        stats: { characters: 0, relationships: 0, locations: 0, worldRecords: 0, stories: 0, assets: 1, totalBytes: 2048 },
      })
      .returning();
    await expect(
      publishMarketplaceListing(attacker.account.id, {
        templateId: tamperedAssetTpl!.id,
        title: "Reuploaded Asset Pack",
        summary: "",
        category: "starter",
        priceCredits: 50,
      }),
    ).rejects.toMatchObject({ status: 403, code: "TEMPLATE_NOT_ORIGINAL" });
  });

  it("runs deterministic Visual AI Consistency Analysis on shot vs character reference image", async () => {
    const { account, project } = await fixture(setup.db);
    const emeraldBuf = await sharp({
      create: { width: 128, height: 72, channels: 3, background: { r: 22, g: 76, b: 48 } },
    })
      .png()
      .toBuffer();

    const refAssetId = randomUUID();
    const shotAssetId = randomUUID();
    for (const [id, name] of [[refAssetId, "char.png"], [shotAssetId, "shot.png"]] as const) {
      await setup.db.insert(storedImages).values({
        id,
        ownerUserId: account.id,
        universeId: project.id,
        assetType: "image",
        originalName: name,
        mime: "image/png",
        bytes: emeraldBuf.length,
        sha256: "a".repeat(64),
        width: 128,
        height: 72,
        readyAt: new Date(),
        approvedAt: new Date(),
      });
      await commitAssetBuffer(account.id, project.id, "image", id, emeraldBuf, "image/png");
    }

    const [char] = await setup.db.insert(characters).values({ universeId: project.id, name: "Lyra" }).returning();
    const [charVer] = await setup.db
      .insert(characterVersions)
      .values({ characterId: char!.id, version: 1, identity: "Scout", imageId: refAssetId, approvedAt: new Date() })
      .returning();
    const [story] = await setup.db.insert(stories).values({ universeId: project.id, title: "S1", language: "en" }).returning();
    const [scene] = await setup.db.insert(scenes).values({ storyId: story!.id, position: 1, title: "Sc1" }).returning();
    const [shot] = await setup.db
      .insert(shots)
      .values({
        sceneId: scene!.id,
        position: 1,
        title: "Sh1",
        action: "Lyra looks up",
        durationMs: 3000,
        characterVersionId: charVer!.id,
        production: { pictureId: shotAssetId, status: "approved" },
      })
      .returning();

    const report = await analyzeShotVisualConsistency(account.id, shot!.id);
    expect(report.mode).toBe("mock");
    expect(report.paletteScore).toBe(100);
    expect(report.identityEvaluated).toBe(false);
    expect(report.comparisons).toHaveLength(1);
  });

  it("manages Organization / Team Workspaces with RBAC invite tokens and shared universe access", async () => {
    const owner = await fixture(setup.db);
    const teammate = await fixture(setup.db);

    // Explorer cannot create team workspace
    await expect(createTeam(owner.account.id, { name: "Blocked Team", description: "" })).rejects.toMatchObject({
      status: 403,
      code: "PLAN_LIMIT_REACHED",
    });

    await grantPlan(setup.db, owner.account.id, "creator");
    const team = await createTeam(owner.account.id, { name: "Verdant Studio Team", description: "Core crew" });

    // Teammate initially cannot access owner's universe
    await expect(getUniverse(teammate.account.id, owner.project.id)).rejects.toMatchObject({ status: 404 });

    // M1: Inviting the organization owner cannot be used to downgrade their role
    await expect(
      inviteTeamMember(owner.account.id, team.id, { email: owner.account.email, role: "reviewer" }),
    ).rejects.toMatchObject({ status: 409, code: "ALREADY_MEMBER" });

    // Invite teammate -> accept -> link universe -> teammate gains access!
    const invite = await inviteTeamMember(owner.account.id, team.id, {
      email: teammate.account.email,
      role: "editor",
    });
    const accepted = await acceptTeamInvitation(teammate.account.id, invite.token);
    expect(accepted.role).toBe("editor");

    await assignUniverseToTeam(owner.account.id, owner.project.id, team.id);
    const sharedUniverse = await getUniverse(teammate.account.id, owner.project.id);
    expect(sharedUniverse.id).toBe(owner.project.id);

    // Remove teammate -> access revoked immediately!
    await removeTeamMember(owner.account.id, team.id, teammate.account.id);
    await expect(getUniverse(teammate.account.id, owner.project.id)).rejects.toMatchObject({ status: 404 });

    // Cleanly unlink universe
    await assignUniverseToTeam(owner.account.id, owner.project.id, null);
    const [unlinked] = await setup.db.select().from(universes).where(eq(universes.id, owner.project.id));
    expect(unlinked?.organizationId).toBeNull();

    // Seat-cap enforcement at accept time even when multiple invites were created beforehand
    const { limits: creatorLimits } = await setup.db.transaction((tx) => readEffectivePlan(tx, owner.account.id));
    const invitees = [];
    for (let i = 0; i < creatorLimits.collaborators + 1; i++) {
      const member = await fixture(setup.db);
      const inv = await inviteTeamMember(owner.account.id, team.id, {
        email: member.account.email,
        role: "reviewer",
      });
      invitees.push({ member, token: inv.token });
    }
    for (let i = 0; i < creatorLimits.collaborators; i++) {
      const ok = await acceptTeamInvitation(invitees[i]!.member.account.id, invitees[i]!.token);
      expect(ok.role).toBe("reviewer");
    }
    const overflow = invitees[creatorLimits.collaborators]!;
    await expect(acceptTeamInvitation(overflow.member.account.id, overflow.token)).rejects.toMatchObject({
      status: 403,
      code: "PLAN_LIMIT_REACHED",
    });
  });
});
