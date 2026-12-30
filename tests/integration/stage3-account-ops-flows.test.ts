import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  auditLogs,
  exportJobs,
  generationJobs,
  generationQuotes,
  communityTemplateListings,
  mockSubscriptions,
  projectTemplates,
  referrals,
  renderJobs,
  storedImages,
  supportTickets,
  user,
} from "@/db/schema";
import { ADMIN_REAUTH_COOKIE_NAME, createAdminReauthCookieValue } from "@/lib/auth/admin-reauth";
import { changeAccountBan } from "@/modules/account/moderation";
import { deleteUserAccount } from "@/modules/account/privacy";
import { createCheckout, simulateCheckout } from "@/modules/billing/service";
import { grantCredit } from "@/modules/credit/ledger";
import { cancelExportJob, enqueueExportJob } from "@/modules/export/jobs";
import {
  listTemplateLibraryListings,
  moderateTemplateLibraryListing,
  publishTemplateLibraryListing,
  unlockTemplateLibraryListing,
  updateTemplateLibraryListing,
} from "@/modules/template-library/service";
import {
  listPublishedPortfolios,
  publicPortfolio,
  savePortfolioEntry,
  savePortfolioProfile,
} from "@/modules/portfolio/service";
import {
  attributeReferralOnSignup,
  ensureUserReferralCode,
  listAccountReferrals,
  listAdminFlaggedReferrals,
  lookupActiveReferralCode,
  processMaturedReferrals,
  qualifyReferralOnPaidCheckout,
} from "@/modules/referral/service";
import { cancelRenderJob } from "@/modules/render/service";
import { createTicketSchema } from "@/modules/support/ticket-contracts";
import {
  createUserTicket,
  getUserTicketDetail,
  replyToAdminTicket,
  updateAdminTicket,
  updateUserTicketStatus,
} from "@/modules/support/tickets";
import {
  acceptTeamInvitation,
  assignUniverseToTeam,
  createTeam,
  deleteTeam,
  inviteTeamMember,
  listTeamInvitations,
  revokeTeamInvitation,
  updateTeam,
  updateTeamMemberRole,
} from "@/modules/teams/service";
import { emptyComposition } from "@/modules/timeline/composition";
import {
  acceptInvitation,
  createInvitation,
  listCollaborators,
  removeCollaborator,
  updateCollaboratorRole,
} from "@/modules/universe/collaboration";
import { createUniverse, setUniverseState } from "@/modules/universe/service";
import { fixture, grantPlan, startTestDatabase } from "./database";
import { jsonRequest, sessionFromAccount, stubTestOrigin, type MockSessionAccount } from "./http-harness";

const state = vi.hoisted(() => ({
  db: null as Database | null,
  account: null as MockSessionAccount,
  adminReauth: true,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, cache: <T extends (...args: never[]) => unknown>(fn: T) => fn };
});
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => {
      if (name === ADMIN_REAUTH_COOKIE_NAME && state.adminReauth && state.account?.role === "admin") {
        return {
          name,
          value: createAdminReauthCookieValue(state.account.id, `session-${state.account.id}`),
        };
      }
      return undefined;
    },
    set: () => undefined,
    delete: () => undefined,
    getAll: () => [],
  }),
}));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, connection: async () => undefined, after: () => undefined };
});
vi.mock("next/cache", () => ({
  revalidatePath: () => undefined,
  revalidateTag: () => undefined,
}));
vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({
    api: {
      getSession: async () => sessionFromAccount(state.account),
    },
  }),
}));

import * as adminReferralResolveRoute from "@/app/api/v1/admin/referrals/[id]/resolve/route";
import * as billingCancelRoute from "@/app/api/v1/billing/cancel/route";
import * as accountExportRoute from "@/app/api/v1/account/export/route";
import * as exportDetailRoute from "@/app/api/v1/exports/[id]/route";
import * as portableLegacyRoute from "@/app/api/v1/universes/[id]/exports/portable/route";

describe("Stage 3 Integration: Account, TemplateLibrary, Teams, Ops & Support Flows (FLOW-007, 009-012, 014-016)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let adminUser: NonNullable<MockSessionAccount>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    stubTestOrigin();
    vi.stubEnv("BETTER_AUTH_SECRET", "stage3-integration-test-secret-0123456789abcdef");
    const [admin] = await setup.db
      .insert(user)
      .values({
        name: "Stage3 Admin",
        email: `s3-admin-${randomUUID().slice(0, 8)}@example.test`,
        role: "admin",
        emailVerified: true,
      })
      .returning();
    adminUser = { ...admin!, locale: "en" };
  });

  afterAll(async () => {
    state.db = null;
    state.account = null;
    await setup?.close();
  });

  it("FLOW-007: admin referrals list joins user emails, filters status, inspects per-account referrals, and resolve requires step-up reauth", async () => {
    const referrer = await fixture(setup.db);
    const referee = await fixture(setup.db);
    const code = await ensureUserReferralCode(setup.db, referrer.account.id, "RefOne");
    await attributeReferralOnSignup(setup.db, {
      refereeUserId: referee.account.id,
      refereeEmail: referee.account.email,
      code,
      paymentMode: "mock",
    });

    const perAccount = await listAccountReferrals(setup.db, referrer.account.id);
    const asReferrer = perAccount.filter((r) => r.role === "referrer");
    expect(asReferrer.length).toBeGreaterThanOrEqual(1);
    expect(asReferrer[0]!.counterpartyEmail).toBe(referee.account.email);

    const pendingList = await listAdminFlaggedReferrals(setup.db, { status: "ATTRIBUTED" });
    const found = pendingList.find((r) => r.refereeUserId === referee.account.id);
    expect(found?.referrerEmail).toBe(referrer.account.email);
    expect(found?.refereeEmail).toBe(referee.account.email);

    // Place referral in HOLD_REVIEW so admin resolve endpoint can transition it
    await setup.db
      .update(referrals)
      .set({ status: "HOLD_REVIEW", holdReason: "MANUAL_TEST_HOLD" })
      .where(eq(referrals.id, found!.id));

    // Step-up reauth enforcement on POST /api/v1/admin/referrals/[id]/resolve
    state.account = adminUser;
    state.adminReauth = false;
    try {
      const denied = await adminReferralResolveRoute.POST(
        jsonRequest(`/api/v1/admin/referrals/${found!.id}/resolve`, {
          body: { action: "reject", note: "Testing reauth gate" },
        }),
        { params: Promise.resolve({ id: found!.id }) },
      );
      expect(denied.status).toBe(403);
      const deniedJson = (await denied.json()) as { error?: { code?: string } };
      expect(deniedJson.error?.code).toBe("ADMIN_REAUTH_REQUIRED");
    } finally {
      state.adminReauth = true;
    }

    const ok = await adminReferralResolveRoute.POST(
      jsonRequest(`/api/v1/admin/referrals/${found!.id}/resolve`, {
        body: { action: "reject", note: "Resolved with step-up reauth" },
      }),
      { params: Promise.resolve({ id: found!.id }) },
    );
    expect(ok.status).toBe(200);
  });

  it("FLOW-009: banning excludes user from public portfolio, templateLibrary & referrals; permanent ban cancels active jobs & sub; banned user retains GDPR/billing self-service only", async () => {
    const creator = await fixture(setup.db);
    const buyer = await fixture(setup.db);
    const referee = await fixture(setup.db);
    await grantPlan(setup.db, creator.account.id, "studio");
    await grantPlan(setup.db, buyer.account.id, "creator");
    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, buyer.account.id, "TOPUP", `ban-buyer-${buyer.account.id}`, 100, null, "mock");
    });

    // Public portfolio + approved templateLibrary listing + active referral code
    const u = await createUniverse(creator.account.id, {
      name: "Banned World",
      description: "Will be hidden on ban",
      genre: "Fantasy",
      projectLanguage: "en",
      template: "blank",
    });
    const slug = `banned-creator-${randomUUID().slice(0, 8)}`;
    await savePortfolioProfile(creator.account.id, { displayName: "Creator Ban", slug, bio: "Bio", isPublic: true });
    await savePortfolioEntry(creator.account.id, u.id, {
      title: "Showcase Entry",
      preview: "Visible before ban",
      published: true,
    });

    const [tpl] = await setup.db
      .insert(projectTemplates)
      .values({
        ownerUserId: creator.account.id,
        scope: "personal",
        name: "Banned Pack",
        description: "Template pack",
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
    const listing = await publishTemplateLibraryListing(creator.account.id, {
      templateId: tpl!.id,
      title: "Banned Seller Listing",
      summary: "Public before ban",
      category: "starter",

    });
    await moderateTemplateLibraryListing(adminUser.id, listing.id, { decision: "approve" });

    const refCode = await ensureUserReferralCode(setup.db, creator.account.id, "Creator");
    expect(await lookupActiveReferralCode(setup.db, refCode)).not.toBeNull();

    // Seed active generation, render, and portable_pack export job before permanent ban
    const [quote] = await setup.db
      .insert(generationQuotes)
      .values({
        ownerUserId: creator.account.id,
        universeId: u.id,
        kind: "image",
        modelCode: "image-draft",
        modelVersion: 1,
        credits: 4,
        prompt: "Active job before ban",
        parameters: { prompt: "Active job before ban" },
        estimatedStorageBytes: 10_000,
        expiresAt: new Date(Date.now() + 600_000),
      })
      .returning({ id: generationQuotes.id });
    const [genJob] = await setup.db
      .insert(generationJobs)
      .values({
        ownerUserId: creator.account.id,
        universeId: u.id,
        quoteId: quote!.id,
        idempotencyKey: `ban-gen-${randomUUID()}`,
        status: "QUEUED",
      })
      .returning({ id: generationJobs.id });
    const [rndAsset] = await setup.db
      .insert(storedImages)
      .values({ ownerUserId: creator.account.id, universeId: u.id, assetType: "video", mime: "video/mp4", bytes: 4096 })
      .returning({ id: storedImages.id });
    const [rndJob] = await setup.db
      .insert(renderJobs)
      .values({
        ownerUserId: creator.account.id,
        universeId: u.id,
        outputAssetId: rndAsset!.id,
        idempotencyKey: `ban-rnd-${randomUUID()}`,
        status: "QUEUED",
        manifest: {
          schemaVersion: 2,
          storyId: randomUUID(),
          revision: 1,
          range: { startMs: 0, endMs: 1000 },
          width: 1280,
          height: 720,
          durationMs: 1000,
          composition: emptyComposition(),
        },
      })
      .returning({ id: renderJobs.id });
    const portableExp = await enqueueExportJob(setup.db, creator.account.id, {
      kind: "portable_pack",
      universeId: u.id,
      idempotencyKey: `ban-port-${randomUUID()}`,
    });

    // Apply permanent ban
    await changeAccountBan(adminUser.id, creator.account.id, {
      action: "ban",
      durationDays: null,
      reason: "Confirmed policy abuse for integration test",
    });

    // Public portfolio & sitemap list exclude banned user
    expect(await publicPortfolio(slug)).toBeNull();
    const publishedList = await listPublishedPortfolios({ viewerId: buyer.account.id });
    expect(publishedList.items.map((p) => p.slug)).not.toContain(slug);

    // TemplateLibrary catalog & purchase exclude banned seller
    const catalog = await listTemplateLibraryListings({});
    expect(catalog.map((l) => l.id)).not.toContain(listing.id);
    await expect(
      unlockTemplateLibraryListing(buyer.account.id, listing.id),
    ).rejects.toMatchObject({ status: 404 });

    // Referrals exclude banned referrer
    expect(await lookupActiveReferralCode(setup.db, refCode)).toBeNull();
    const attr = await attributeReferralOnSignup(setup.db, {
      refereeUserId: referee.account.id,
      refereeEmail: referee.account.email,
      code: refCode,
      paymentMode: "mock",
    });
    expect(attr.attributed).toBe(false);

    // Active gen/render/portable_pack jobs cancelled on permanent ban, and sub flagged cancelAtPeriodEnd
    const [gAfter] = await setup.db.select({ status: generationJobs.status }).from(generationJobs).where(eq(generationJobs.id, genJob!.id));
    expect(gAfter?.status).toBe("CANCELLED");
    const [rAfter] = await setup.db.select({ status: renderJobs.status, errorCode: renderJobs.errorCode }).from(renderJobs).where(eq(renderJobs.id, rndJob!.id));
    expect(rAfter?.status).toBe("FAILED");
    expect(rAfter?.errorCode).toBe("ACCOUNT_BANNED");
    const [eAfter] = await setup.db.select({ status: exportJobs.status }).from(exportJobs).where(eq(exportJobs.id, portableExp.id));
    expect(eAfter?.status).toBe("EXPIRED");

    // Banned user self-service: CAN access account export & billing cancel, CANNOT read portable_pack export
    const [creatorRow] = await setup.db.select().from(user).where(eq(user.id, creator.account.id));
    state.account = { ...creatorRow!, locale: "en" };

    const billingRes = await billingCancelRoute.POST(jsonRequest("/api/v1/billing/cancel", { body: {} }));
    expect([200, 409]).toContain(billingRes.status); // Passes authz (not 403 ACCOUNT_BANNED!)

    const exportReqRes = await accountExportRoute.POST(
      jsonRequest("/api/v1/account/export", {
        body: {},
        headers: { "Idempotency-Key": `ban-gdpr-${randomUUID()}` },
      }),
    );
    expect(exportReqRes.status).toBe(202);
    const { data: gdprJob } = (await exportReqRes.json()) as { data: { id: string } };

    const gdprDetail = await exportDetailRoute.GET(
      jsonRequest(`/api/v1/exports/${gdprJob.id}`, { method: "GET" }),
      { params: Promise.resolve({ id: gdprJob.id }) },
    );
    expect(gdprDetail.status).toBe(200);

    const portableDetail = await exportDetailRoute.GET(
      jsonRequest(`/api/v1/exports/${portableExp.id}`, { method: "GET" }),
      { params: Promise.resolve({ id: portableExp.id }) },
    );
    expect(portableDetail.status).toBe(403);

    // Referral payout hold when referee gets banned after attribution
    const cleanRef = await fixture(setup.db);
    const soonBannedReferee = await fixture(setup.db);
    const cleanCode = await ensureUserReferralCode(setup.db, cleanRef.account.id, "Clean");
    await attributeReferralOnSignup(setup.db, {
      refereeUserId: soonBannedReferee.account.id,
      refereeEmail: soonBannedReferee.account.email,
      code: cleanCode,
      paymentMode: "mock",
    });
    const refereeIntent = await createCheckout(
      setup.db,
      soonBannedReferee.account.id,
      { kind: "subscription", code: "starter" },
      `ban-ref-co-${randomUUID()}`,
    );
    await changeAccountBan(adminUser.id, soonBannedReferee.account.id, {
      action: "ban",
      durationDays: 7,
      reason: "Suspicious refund pattern test",
    });
    const qual = await setup.db.transaction((tx) =>
      qualifyReferralOnPaidCheckout(tx, {
        refereeUserId: soonBannedReferee.account.id,
        planCode: "starter",
        interval: "month",
        checkoutIntentId: refereeIntent.id,
        paymentMode: "mock",
      }),
    );
    expect(qual?.status).toBe("HOLD_REVIEW");
    const matured = await processMaturedReferrals(setup.db);
    expect(matured).toBe(0);
  });

  it("FLOW-010: updateTemplateLibraryListing clears summary to empty string, resets APPROVED -> PENDING_REVIEW, and clears moderationNote", async () => {
    const seller = await fixture(setup.db);
    const [tpl] = await setup.db
      .insert(projectTemplates)
      .values({
        ownerUserId: seller.account.id,
        scope: "personal",
        name: "Editable Pack",
        description: "Desc",
        genre: "Sci-Fi",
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

    const listing = await publishTemplateLibraryListing(seller.account.id, {
      templateId: tpl!.id,
      title: "Original Title",
      summary: "Original summary text",
      category: "starter",

    });
    await moderateTemplateLibraryListing(adminUser.id, listing.id, {
      decision: "approve",
      note: "Looks good initially",
    });

    const updated = await updateTemplateLibraryListing(seller.account.id, listing.id, {
      title: "Revised Title",
      summary: "",
    });
    expect(updated.summary).toBe("");
    expect(updated.status).toBe("PENDING_REVIEW");

    const [row] = await setup.db
      .select({ moderationNote: communityTemplateListings.moderationNote, status: communityTemplateListings.status })
      .from(communityTemplateListings)
      .where(eq(communityTemplateListings.id, listing.id));
    expect(row?.moderationNote).toBeNull();
    expect(row?.status).toBe("PENDING_REVIEW");
  });

  it("FLOW-011 & FLOW-012: team audit logs, invitations list/revoke, member role update, collaborator role update, self-leave on archived universe, and archived team-assign guard", async () => {
    const owner = await fixture(setup.db);
    const member = await fixture(setup.db);
    await grantPlan(setup.db, owner.account.id, "studio");

    const team = await createTeam(owner.account.id, { name: "Alpha Studio", description: "" });
    await updateTeam(owner.account.id, team.id, { name: "Alpha Studio Renamed" });

    // Invite -> list -> revoke -> reinvite -> accept -> role update
    const inv1 = await inviteTeamMember(owner.account.id, team.id, { email: member.account.email, role: "editor" });
    const pendingBefore = await listTeamInvitations(owner.account.id, team.id);
    expect(pendingBefore.some((i) => i.id === inv1.id)).toBe(true);
    await revokeTeamInvitation(owner.account.id, team.id, inv1.id);
    const pendingAfter = await listTeamInvitations(owner.account.id, team.id);
    expect(pendingAfter.some((i) => i.id === inv1.id)).toBe(false);

    const inv2 = await inviteTeamMember(owner.account.id, team.id, { email: member.account.email, role: "editor" });
    await acceptTeamInvitation(member.account.id, inv2.token);

    // Owner updates member role editor -> admin -> reviewer; self-change blocked
    const promoted = await updateTeamMemberRole(owner.account.id, team.id, member.account.id, { role: "admin" });
    expect(promoted.role).toBe("admin");
    await expect(updateTeamMemberRole(owner.account.id, team.id, owner.account.id, { role: "editor" })).rejects.toMatchObject({
      status: 409,
    });

    // Direct project collaborator role update + archived universe guards + self-leave
    const u = await createUniverse(owner.account.id, {
      name: "Collab Project",
      description: "Shared",
      genre: "Drama",
      projectLanguage: "en",
      template: "blank",
    });
    const collabInv = await createInvitation(owner.account.id, u.id, { email: member.account.email, role: "editor" }, "en");
    await acceptInvitation(member.account.id, collabInv.invitePath.split("/").pop()!);

    const updatedCollab = await updateCollaboratorRole(owner.account.id, u.id, member.account.id, { role: "reviewer" });
    expect(updatedCollab.role).toBe("reviewer");

    // Archive project -> FLOW-012 blocks assigning archived project to team
    await setUniverseState(owner.account.id, u.id, "archive");
    await expect(assignUniverseToTeam(owner.account.id, u.id, team.id)).rejects.toMatchObject({
      status: 409,
      code: "UNIVERSE_ARCHIVED",
    });

    // Direct collaborator CAN still self-leave even when project is archived!
    await removeCollaborator(member.account.id, u.id, member.account.id);
    const remaining = await listCollaborators(owner.account.id, u.id);
    expect(remaining.members.some((m) => m.userId === member.account.id)).toBe(false);

    // Delete team & verify audit logs were recorded for updateTeam and deleteTeam
    await deleteTeam(owner.account.id, team.id);
    const teamAudits = await setup.db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(and(eq(auditLogs.entityType, "organization"), eq(auditLogs.entityId, team.id)));
    expect(teamAudits.map((a) => a.action)).toEqual(expect.arrayContaining(["team.updated", "team.deleted"]));
  });

  it("FLOW-014: cancelRenderJob & cancelExportJob free slots/bytes and reject completed jobs; legacy portable route emits Deprecation header", async () => {
    const owner = await fixture(setup.db);
    await grantPlan(setup.db, owner.account.id, "studio");
    const u = await createUniverse(owner.account.id, {
      name: "Cancelable World",
      description: "Jobs",
      genre: "Drama",
      projectLanguage: "en",
      template: "blank",
    });

    // Seed QUEUED and COMPLETED render jobs
    const [qAsset, cAsset] = await setup.db
      .insert(storedImages)
      .values([
        { ownerUserId: owner.account.id, universeId: u.id, assetType: "video", mime: "video/mp4", bytes: 50_000 },
        {
          ownerUserId: owner.account.id,
          universeId: u.id,
          assetType: "video",
          originalName: "completed.mp4",
          mime: "video/mp4",
          bytes: 50_000,
          sha256: "b".repeat(64),
          width: 1280,
          height: 720,
          durationMs: 1000,
          readyAt: new Date(),
        },
      ])
      .returning({ id: storedImages.id });
    const manifest = {
      schemaVersion: 2 as const,
      storyId: randomUUID(),
      revision: 1,
      range: { startMs: 0, endMs: 1000 },
      width: 1280,
      height: 720,
      durationMs: 1000,
      composition: emptyComposition(),
    };
    const [qRender, cRender] = await setup.db
      .insert(renderJobs)
      .values([
        { ownerUserId: owner.account.id, universeId: u.id, outputAssetId: qAsset!.id, idempotencyKey: `cr-q-${randomUUID()}`, status: "QUEUED", manifest },
        { ownerUserId: owner.account.id, universeId: u.id, outputAssetId: cAsset!.id, idempotencyKey: `cr-c-${randomUUID()}`, status: "COMPLETED", manifest },
      ])
      .returning({ id: renderJobs.id });

    const cancelledRender = await cancelRenderJob(setup.db, owner.account.id, qRender!.id);
    expect(cancelledRender.status).toBe("FAILED");
    expect(cancelledRender.errorCode).toBe("CANCELLED");
    const [shrunkAsset] = await setup.db.select({ bytes: storedImages.bytes }).from(storedImages).where(eq(storedImages.id, qAsset!.id));
    expect(shrunkAsset?.bytes).toBe(1);

    await expect(cancelRenderJob(setup.db, owner.account.id, cRender!.id)).rejects.toMatchObject({ status: 409 });

    // Cancel QUEUED export job & reject COMPLETED export job
    const queuedExp = await enqueueExportJob(setup.db, owner.account.id, {
      kind: "account_export",
      idempotencyKey: `ce-q-${randomUUID()}`,
    });
    const cancelledExp = await cancelExportJob(setup.db, owner.account.id, queuedExp.id);
    expect(cancelledExp.status).toBe("EXPIRED");
    expect(cancelledExp.errorCode).toBe("CANCELLED");

    const [doneExp] = await setup.db
      .insert(exportJobs)
      .values({
        ownerUserId: owner.account.id,
        kind: "account_export",
        status: "COMPLETED",
        idempotencyKey: `ce-c-${randomUUID()}`,
      })
      .returning({ id: exportJobs.id });
    await expect(cancelExportJob(setup.db, owner.account.id, doneExp!.id)).rejects.toMatchObject({ status: 409 });

    // Legacy GET /api/v1/universes/[id]/exports/portable emits Deprecation: true
    const [ownerRow] = await setup.db.select().from(user).where(eq(user.id, owner.account.id));
    state.account = { ...ownerRow!, locale: "en" };
    const depRes = await portableLegacyRoute.GET(
      jsonRequest(`/api/v1/universes/${u.id}/exports/portable`, { method: "GET" }),
      { params: Promise.resolve({ id: u.id }) },
    );
    expect(depRes.status).toBe(200);
    expect(depRes.headers.get("Deprecation")).toBe("true");
  });

  it("FLOW-015: enforces admin close lock, admin unlock, 14-day reopen window, and auto waiting_user on admin public reply", async () => {
    const owner = await fixture(setup.db);
    const ticket = await createUserTicket(
      owner.account.id,
      createTicketSchema.parse({
        category: "billing",
        subject: "Reopen policy ticket",
        body: "Testing admin lock and 14-day reopen window rules.",
      }),
    );

    // Admin closes ticket -> locked by default
    const closedByAdmin = await updateAdminTicket(adminUser.id, ticket.id, { status: "closed" });
    expect(closedByAdmin.lockedByAdmin).toBe(true);

    const detailLocked = await getUserTicketDetail(owner.account.id, ticket.id);
    expect(detailLocked.canReopen).toBe(false);
    expect(detailLocked.reopenBlockedReason).toBe("locked_by_admin");

    await expect(updateUserTicketStatus(owner.account.id, ticket.id, { action: "reopen" })).rejects.toMatchObject({
      status: 403,
      code: "TICKET_LOCKED_BY_ADMIN",
    });

    // Admin unlocks -> user CAN reopen
    const unlocked = await updateAdminTicket(adminUser.id, ticket.id, { lockReopen: false });
    expect(unlocked.lockedByAdmin).toBe(false);
    const reopened = await updateUserTicketStatus(owner.account.id, ticket.id, { action: "reopen" });
    expect(reopened.status).toBe("open");

    // User closes -> backdate closedAt 20 days ago -> reopen rejected with 409 TICKET_REOPEN_WINDOW_EXPIRED
    await updateUserTicketStatus(owner.account.id, ticket.id, { action: "close" });
    await setup.db
      .update(supportTickets)
      .set({ closedAt: new Date(Date.now() - 20 * 86_400_000) })
      .where(eq(supportTickets.id, ticket.id));
    await expect(updateUserTicketStatus(owner.account.id, ticket.id, { action: "reopen" })).rejects.toMatchObject({
      status: 409,
      code: "TICKET_REOPEN_WINDOW_EXPIRED",
    });

    // Admin public reply on closed ticket automatically transitions to waiting_user & unlocks
    const replied = await replyToAdminTicket(adminUser.id, ticket.id, {
      body: "Follow-up clarification from support team.",
      internalNote: false,
    });
    expect(replied.status).toBe("waiting_user");
    expect(replied.lockedByAdmin).toBe(false);
  });

  it("FLOW-016: deleteUserAccount requires acknowledgeSubscriptionCancellation when active paid subscription exists", async () => {
    const subscriber = await fixture(setup.db);
    const checkout = await createCheckout(
      setup.db,
      subscriber.account.id,
      { kind: "subscription", code: "starter" },
      `s3-del-sub-${randomUUID()}`,
    );
    await simulateCheckout(setup.db, subscriber.account.id, checkout.id, "confirm");

    // Without acknowledgement -> 409 SUBSCRIPTION_CANCELLATION_ACK_REQUIRED
    await expect(
      deleteUserAccount(subscriber.account.id, { confirmationText: "DELETE MY ACCOUNT" }),
    ).rejects.toMatchObject({
      status: 409,
      code: "SUBSCRIPTION_CANCELLATION_ACK_REQUIRED",
    });

    // With acknowledgement -> succeeds and soft-deletes user & ends subscription
    const res = await deleteUserAccount(subscriber.account.id, {
      confirmationText: "DELETE MY ACCOUNT",
      acknowledgeSubscriptionCancellation: true,
    });
    expect(res.deleted).toBe(true);

    const subs = await setup.db
      .select({ cancelAtPeriodEnd: mockSubscriptions.cancelAtPeriodEnd })
      .from(mockSubscriptions)
      .where(inArray(mockSubscriptions.ownerUserId, [subscriber.account.id]));
    expect(subs.length).toBeGreaterThan(0);
    expect(subs.every((s) => s.cancelAtPeriodEnd === true)).toBe(true);
  });
});
