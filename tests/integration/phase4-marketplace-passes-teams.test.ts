import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  billingReviews,
  characters,
  characterVersions,
  projectPasses,
  projectTemplates,
  scenes,
  shots,
  storedImages,
  stories,
  universes,
  user,
} from "@/db/schema";
import { commitAssetBuffer } from "@/modules/asset/storage";
import { createProjectPassCheckout, listActiveProjectPasses } from "@/modules/billing/project-pass";
import { simulateCheckout } from "@/modules/billing/service";
import { expireAndReadCredit, grantCredit } from "@/modules/credit/ledger";
import {
  deleteMarketplaceListing,
  listMarketplaceListings,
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
import { deletePersonalTemplate } from "@/modules/universe/templates";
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

describe("Phase 4 Integration: Marketplace, One-Project Pass, Visual Consistency & Team Workspaces", () => {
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
  });

  it("elevates ONLY the target universe to Creator capabilities via One-Project Pass", async () => {
    const { account, project: universeA } = await fixture(setup.db);
    const [universeB] = await setup.db
      .insert(universes)
      .values({ ownerUserId: account.id, name: "Unboosted Project", projectLanguage: "en" })
      .returning();

    const passRes = await createProjectPassCheckout(
      setup.db,
      account.id,
      { universeId: universeA.id, locale: "en" },
      `pass-${randomUUID()}`,
    );
    expect(passRes.status).toBe("PAID");
    expect(passRes.credits).toBe(300);

    const activePasses = await listActiveProjectPasses(setup.db, account.id);
    expect(activePasses).toHaveLength(1);
    expect(activePasses[0]?.universeId).toBe(universeA.id);

    await setup.db.transaction(async (tx) => {
      const planA = await readEffectivePlan(tx, account.id, new Date(), universeA.id);
      const planB = await readEffectivePlan(tx, account.id, new Date(), universeB!.id);

      expect(planA.projectPassActive).toBe(true);
      expect(planA.limits.maxRenderHeight).toBe(1080);
      expect(planA.limits.renderWatermark).toBe(false);
      expect(planA.limits.aiAutoCaption).toBe(true);

      expect(planB.projectPassActive).toBe(false);
      expect(planB.limits.maxRenderHeight).toBe(720);
      expect(planB.limits.renderWatermark).toBe(true);
      expect(planB.limits.aiAutoCaption).toBe(false);
    });

    // Refund immediately revokes the One-Project Pass & restores base Explorer limits
    await simulateCheckout(setup.db, account.id, passRes.intentId, "refund");
    const [revokedRow] = await setup.db
      .select()
      .from(projectPasses)
      .where(eq(projectPasses.checkoutIntentId, passRes.intentId));
    expect(revokedRow?.revokedAt).not.toBeNull();
    expect(await listActiveProjectPasses(setup.db, account.id)).toHaveLength(0);

    await setup.db.transaction(async (tx) => {
      const planAfterRefund = await readEffectivePlan(tx, account.id, new Date(), universeA.id);
      expect(planAfterRefund.projectPassActive).toBe(false);
      expect(planAfterRefund.limits.renderWatermark).toBe(true);
      expect(planAfterRefund.limits.aiAutoCaption).toBe(false);
    });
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
