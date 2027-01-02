import { randomUUID } from "node:crypto";
import { and, count, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  auditLogs, billingReviews, creditGrants, creditLedger, generationJobs, generationModelCatalog, generationQuotes,
  mockSubscriptions, paymentWebhookFailures, plans, storedImages, user,
} from "@/db/schema";
import { getAdminAnalytics } from "@/modules/admin/analytics";
import { adminOverview } from "@/modules/admin/overview";
import {
  adjustCredits, billingReviewResolutionInput, creditAdjustmentInput, listAccountCreditLedger,
  lookupAccounts, readAdminAccount, resolveBillingReview, resolveReconciliationJob,
} from "@/modules/admin/operations";
import {
  activatePlanVersion, createPlanVersion, mapDodoPlanProduct, planVersionInput,
} from "@/modules/admin/plans";
import { updateModel, listModelVersions } from "@/modules/admin/models";
import { grantCredit } from "@/modules/credit/ledger";
import { quoteInput } from "@/modules/generation/contracts";
import { createQuote, listModels, submitJob } from "@/modules/generation/service";
import { fixture, startTestDatabase } from "./database";

const state = vi.hoisted(() => ({
  db: null as Database | null,
  dodoMode: "test" as "test" | "live",
  validations: [] as Array<{ productId: string; kind: "subscription" | "topup"; priceCents: number; interval?: string }>,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));
vi.mock("@/modules/billing/dodo-provider", () => ({
  dodoMode: () => state.dodoMode,
  dodoClient: () => ({}),
  productCode: (kind: string, code: string, mode: string, interval = "month") =>
    `${kind}-${code}${kind === "subscription" && interval === "year" ? "-annual" : ""}-${mode}`,
  validateDodoProduct: async (
    _client: unknown, productId: string, kind: "subscription" | "topup", priceCents: number, interval = "month",
  ) => {
    state.validations.push({ productId, kind, priceCents, interval });
    return { currency: "USD", price: priceCents };
  },
}));

describe("admin operations with PostgreSQL", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });
  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });
  beforeEach(() => {
    vi.stubEnv("KISALORA_ENV", "test");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");
    vi.stubEnv("AI_PROVIDER_MODE", "mock");
    state.dodoMode = "test";
    state.validations.length = 0;
  });

  async function admin() {
    const result = await fixture(setup.db);
    await setup.db.update(user).set({ role: "admin" }).where(eq(user.id, result.account.id));
    return result.account;
  }

  it("records manual credit grants with an actor and reason and accepts only exact retries", async () => {
    const customer = await fixture(setup.db);
    const operator = await admin();
    const input = creditAdjustmentInput.parse({
      requestId: randomUUID(), credits: 45, reason: "Support approved a billing correction.", confirm: true,
    });

    const first = await adjustCredits(operator.id, customer.account.id, input);
    const retry = await adjustCredits(operator.id, customer.account.id, input);
    expect(first).toMatchObject({ credits: 45, duplicate: false });
    expect(retry).toMatchObject({ grantId: first.grantId, credits: 45, duplicate: true });
    await expect(adjustCredits(operator.id, customer.account.id, {
      ...input, reason: "Different billing correction reason.",
    })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    expect(creditAdjustmentInput.safeParse({ ...input, confirm: false }).success).toBe(false);

    const [grant] = await setup.db.select().from(creditGrants).where(eq(creditGrants.id, first.grantId));
    const [audit] = await setup.db.select().from(auditLogs).where(and(
      eq(auditLogs.action, "credit.manual_adjustment"), eq(auditLogs.entityId, first.grantId),
    ));
    expect(grant).toMatchObject({ ownerUserId: customer.account.id, mode: "mock", totalCredits: 45 });
    expect(audit).toMatchObject({ actorUserId: operator.id, details: {
      ownerUserId: customer.account.id, credits: 45, reason: input.reason, requestId: input.requestId,
    } });
  });

  it("resolves billing reviews and posts audited compensation atomically", async () => {
    const customer = await fixture(setup.db);
    const operator = await admin();
    const [review] = await setup.db.insert(billingReviews).values({
      ownerUserId: customer.account.id, providerPaymentId: `mock:${randomUUID()}`, paymentMode: "mock",
    }).returning();
    const requestId = randomUUID();
    const decision = billingReviewResolutionInput.parse({
      resolution: "credited", note: "Credit the customer after payment review.",
      credits: 80, requestId, confirm: true,
    });

    const resolved = await resolveBillingReview(operator.id, review!.id, decision);
    const retry = await resolveBillingReview(operator.id, review!.id, decision);
    expect(resolved).toMatchObject({ resolution: "credited", resolvedBy: operator.id });
    expect(retry).toMatchObject({ id: review!.id, resolution: "credited" });
    expect(billingReviewResolutionInput.safeParse({ resolution: "credited", note: "A valid review note.",
      credits: 80, requestId, confirm: false }).success).toBe(false);

    const adjustments = await setup.db.select().from(creditGrants).where(and(
      eq(creditGrants.ownerUserId, customer.account.id), eq(creditGrants.source, "ADJUSTMENT"),
    ));
    expect(adjustments).toHaveLength(1);
    expect(adjustments[0]).toMatchObject({ mode: "mock", totalCredits: 80 });
    const [reviewAudit] = await setup.db.select().from(auditLogs).where(and(
      eq(auditLogs.action, "billing.review.resolved"), eq(auditLogs.entityId, review!.id),
    ));
    expect(reviewAudit?.actorUserId).toBe(operator.id);
    const [creditAudit] = await setup.db.select().from(auditLogs).where(and(
      eq(auditLogs.action, "credit.manual_adjustment"), eq(auditLogs.entityId, adjustments[0]!.id),
    ));
    expect(creditAudit?.actorUserId).toBe(operator.id);
    expect(await setup.db.select().from(creditLedger).where(eq(creditLedger.grantId, adjustments[0]!.id)))
      .toMatchObject([{ availableDelta: 80, reservedDelta: 0 }]);
  });

  it("shows only unexpired credits as available in account lookup", async () => {
    const customer = await fixture(setup.db);
    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, customer.account.id, "ADJUSTMENT", `admin-test-expired:${randomUUID()}`,
        11, new Date(Date.now() - 1_000), "mock");
      await grantCredit(tx, customer.account.id, "ADJUSTMENT", `admin-test-current:${randomUUID()}`,
        23, null, "mock");
    });

    const accounts = await lookupAccounts(customer.account.email);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ id: customer.account.id, availableCredits: 23, reservedCredits: 0 });
    expect(await listAccountCreditLedger(customer.account.id)).toHaveLength(2);
  });

  it("versions plan prices and limits only after an exact Dodo mapping and preserves existing subscriptions", async () => {
    vi.stubEnv("KISALORA_ENV", "staging");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "test");
    const customer = await fixture(setup.db);
    const operator = await admin();
    const [starter] = await setup.db.select().from(plans).where(and(
      eq(plans.code, "starter"), eq(plans.active, true),
    ));
    if (!starter) throw new Error("Missing active Starter plan.");
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: customer.account.id, planId: starter.id, paymentMode: "test",
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000),
      providerSubscriptionId: "subscription-v1-contract",
    });
    const draft = await createPlanVersion(operator.id, planVersionInput.parse({
      code: "starter", priceCents: 1_200,
      limits: { ...starter.limits, credits: 700, universes: 8 },
    }));

    expect(draft).toMatchObject({ code: "starter", version: 2, active: false, priceCents: 1_200 });
    await expect(activatePlanVersion(operator.id, draft.id)).rejects.toMatchObject({ code: "PLAN_PRODUCT_UNVERIFIED" });
    const mapping = await mapDodoPlanProduct(operator.id, draft.id, {
      paymentMode: "test", billingInterval: "month", productId: "starter-monthly-v2",
    });
    expect(mapping).toMatchObject({ planId: draft.id, paymentMode: "test", billingInterval: "month", validated: true });
    expect(state.validations).toEqual([{ productId: "starter-monthly-v2", kind: "subscription", priceCents: 1_200, interval: "month" }]);

    // Still blocked until the annual Dodo product is mapped & verified
    await expect(activatePlanVersion(operator.id, draft.id)).rejects.toMatchObject({ code: "PLAN_PRODUCT_UNVERIFIED" });
    const annualMapping = await mapDodoPlanProduct(operator.id, draft.id, {
      paymentMode: "test", billingInterval: "year", productId: "starter-annual-v2",
    });
    expect(annualMapping).toMatchObject({ planId: draft.id, paymentMode: "test", billingInterval: "year", validated: true });

    await activatePlanVersion(operator.id, draft.id);
    expect(state.validations).toHaveLength(4);
    const [oldVersion] = await setup.db.select().from(plans).where(eq(plans.id, starter.id));
    const [newVersion] = await setup.db.select().from(plans).where(eq(plans.id, draft.id));
    const [subscription] = await setup.db.select().from(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, customer.account.id));
    expect(oldVersion?.active).toBe(false);
    expect(newVersion).toMatchObject({ active: true, version: 2, priceCents: 1_200 });
    expect(subscription?.planId).toBe(starter.id);
    const planAudits = await setup.db.select().from(auditLogs).where(and(
      eq(auditLogs.actorUserId, operator.id), eq(auditLogs.entityType, "plan"),
    ));
    expect(planAudits.map(({ action }) => action)).toEqual(expect.arrayContaining([
      "plan.version.created", "plan.product.verified", "plan.version.deactivated", "plan.version.activated",
    ]));
  });

  it("publishes versioned model settings and blocks disabled models and stale quotes", async () => {
    const customer = await fixture(setup.db);
    const operator = await admin();
    const initialDraft = (await listModels(setup.db)).find((m) => m.code === "image-draft");
    const v0 = initialDraft?.version ?? 1;
    const v1 = v0 + 1;
    const v2 = v0 + 2;

    const updated = await updateModel(operator.id, "image-draft", { enabled: true, credits: 3 });
    expect(updated).toMatchObject({ code: "image-draft", version: v1, enabled: true, credits: 3 });
    expect(await listModels(setup.db)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "image-draft", version: v1, credits: 3 }),
    ]));

    const quote = await createQuote(setup.db, customer.account.id, quoteInput.parse({
      universeId: customer.project.id, modelCode: "image-draft", kind: "image",
      parameters: { prompt: "A versioned model quote." },
    }));
    expect(quote).toMatchObject({ modelVersion: v1, creditAmount: 3 });
    const disabled = await updateModel(operator.id, "image-draft", { enabled: false, credits: 3 });
    expect(disabled).toMatchObject({ version: v2, enabled: false });
    await expect(createQuote(setup.db, customer.account.id, quoteInput.parse({
      universeId: customer.project.id, modelCode: "image-draft", kind: "image",
      parameters: { prompt: "Disabled models cannot be quoted." },
    }))).rejects.toMatchObject({ code: "MODEL_DISABLED" });
    await expect(submitJob(setup.db, customer.account.id, {
      quoteId: quote.quoteId, acknowledgedWarningIds: [],
    }, randomUUID())).rejects.toMatchObject({ code: "QUOTE_EXPIRED" });

    const versions = await listModelVersions();
    const draftVersions = versions.filter(({ code }) => code === "image-draft").map(({ version, active }) => ({ version, active }));
    expect(draftVersions.slice(0, 3)).toEqual([
      { version: v2, active: true },
      { version: v1, active: false },
      { version: v0, active: false },
    ]);
    const [activeModelCount] = await setup.db.select({ total: count() }).from(generationModelCatalog).where(and(
      eq(generationModelCatalog.code, "image-draft"), eq(generationModelCatalog.active, true),
    ));
    expect(activeModelCount.total).toBe(1);
  });

  it("counts images separately from other media in the admin overview", async () => {
    const customer = await fixture(setup.db);
    await admin();
    const now = new Date();
    await setup.db.insert(storedImages).values([
      { ownerUserId: customer.account.id, universeId: customer.project.id, assetType: "image",
        originalName: "reference.png", mime: "image/png", bytes: 120, sha256: "a".repeat(64),
        width: 32, height: 32, readyAt: now },
      { ownerUserId: customer.account.id, universeId: customer.project.id, assetType: "video",
        originalName: "scene.mp4", mime: "video/mp4", bytes: 340, sha256: "b".repeat(64),
        width: 1280, height: 720, durationMs: 1_000, readyAt: now },
      { ownerUserId: customer.account.id, universeId: customer.project.id, assetType: "audio",
        originalName: "dialogue.mp3", mime: "audio/mpeg", bytes: 560, sha256: "c".repeat(64),
        durationMs: 1_000, readyAt: now },
    ]);
    await setup.db.insert(paymentWebhookFailures).values({
      eventId: `admin-overview-${randomUUID()}`, paymentMode: "test", failureCode: "TEMPORARY_FAILURE",
    });

    const overview = await adminOverview("admin");
    expect(overview).toMatchObject({ images: 1, imageBytes: 120, media: { files: 3, bytes: 1_020 },
      billing: { webhookFailureCount: 1 } });
    expect(overview.worker).toEqual({ lastSeenAt: null });
    await expect(adminOverview("user")).rejects.toMatchObject({ status: 403 });
  });

  it("IT3-01 & IT3-02: excludes revoked grants, foreign payment modes, and soft-deleted subscribers from admin accounts and analytics", async () => {
    const activeCustomer = await fixture(setup.db);
    const deletedCustomer = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.active, true)));
    if (!starter) throw new Error("Missing active Starter plan.");

    const beforeAnalytics = await getAdminAnalytics("30d");

    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, activeCustomer.account.id, "ADJUSTMENT", `it3-valid:${randomUUID()}`, 37, null, "mock");
      const revokedId = await grantCredit(tx, activeCustomer.account.id, "ADJUSTMENT", `it3-revoked:${randomUUID()}`, 55, null, "mock");
      if (revokedId) {
        await tx.update(creditGrants).set({ revokedAt: new Date() }).where(eq(creditGrants.id, revokedId));
      }
      const testGrantId = await grantCredit(tx, activeCustomer.account.id, "ADJUSTMENT", `it3-test-mode:${randomUUID()}`, 91, null, "test");
      if (testGrantId) {
        await tx.insert(creditLedger).values({
          ownerUserId: activeCustomer.account.id,
          grantId: testGrantId,
          eventKey: `it3-test-commit:${randomUUID()}`,
          type: "COMMIT",
          availableDelta: 0,
          reservedDelta: -41,
        });
      }
    });

    await setup.db.insert(mockSubscriptions).values([
      {
        ownerUserId: activeCustomer.account.id,
        planId: starter.id,
        paymentMode: "mock",
        periodStart: new Date(Date.now() - 60_000),
        periodEnd: new Date(Date.now() + 30 * 86_400_000),
      },
      {
        ownerUserId: deletedCustomer.account.id,
        planId: starter.id,
        paymentMode: "mock",
        periodStart: new Date(Date.now() - 60_000),
        periodEnd: new Date(Date.now() + 30 * 86_400_000),
      },
    ]);
    await setup.db.update(user).set({ deletedAt: new Date() }).where(eq(user.id, deletedCustomer.account.id));

    const lookedUp = await lookupAccounts(activeCustomer.account.email);
    expect(lookedUp[0]?.availableCredits).toBe(37);
    const readOne = await readAdminAccount(activeCustomer.account.id);
    expect(readOne?.availableCredits).toBe(37);

    const afterAnalytics = await getAdminAnalytics("30d");
    expect(afterAnalytics.kpis.creditsGranted - beforeAnalytics.kpis.creditsGranted).toBe(37);
    expect(afterAnalytics.kpis.creditsCommitted - beforeAnalytics.kpis.creditsCommitted).toBe(0);
    expect(afterAnalytics.kpis.activePaidSubscribers - beforeAnalytics.kpis.activePaidSubscribers).toBe(1);
    expect(afterAnalytics.kpis.mrrCents - beforeAnalytics.kpis.mrrCents).toBe(starter.priceCents);
  });

  it("IT3-10: deletes unready reconciliation storage object only after DB transaction commits", async () => {
    const customer = await fixture(setup.db);
    const operator = await admin();
    const storageMod = await import("@/modules/asset/storage");
    const deleteSpy = vi.spyOn(storageMod, "deleteAssetObject").mockResolvedValue(undefined);

    const [quote] = await setup.db.insert(generationQuotes).values({
      ownerUserId: customer.account.id,
      universeId: customer.project.id,
      modelCode: "image-draft",
      modelVersion: 1,
      kind: "image",
      providerMode: "mock",
      prompt: "Reconciliation release ordering test",
      credits: 10,
      estimatedStorageBytes: 1024,
      expiresAt: new Date(Date.now() + 600_000),
    }).returning({ id: generationQuotes.id });

    const [job] = await setup.db.insert(generationJobs).values({
      ownerUserId: customer.account.id,
      universeId: customer.project.id,
      quoteId: quote!.id,
      provider: "mock",
      modelCode: "image-draft",
      modelVersion: 1,
      status: "RECONCILIATION",
      idempotencyKey: `it3-recon-${randomUUID()}`,
    }).returning({ id: generationJobs.id });

    const [unready] = await setup.db.insert(storedImages).values({
      ownerUserId: customer.account.id,
      universeId: customer.project.id,
      assetType: "image",
      generationJobId: job!.id,
      originalName: "pending.png",
      mime: "image/png",
      bytes: 1024,
      sha256: "d".repeat(64),
      width: 64,
      height: 64,
      readyAt: null,
    }).returning({ id: storedImages.id });

    let statusDuringDelete: string | undefined;
    deleteSpy.mockImplementationOnce(async () => {
      const [currentJob] = await setup.db.select({ status: generationJobs.status })
        .from(generationJobs)
        .where(eq(generationJobs.id, job!.id));
      statusDuringDelete = currentJob?.status;
    });

    await resolveReconciliationJob(operator.id, job!.id, {
      action: "release",
      note: "Verified failed upstream, releasing safely.",
    });

    expect(deleteSpy).toHaveBeenCalledWith(customer.account.id, customer.project.id, "image", unready!.id);
    // Visible as FAILED from an outside connection ONLY if deleteAssetObject ran post-commit!
    expect(statusDuringDelete).toBe("FAILED");
    deleteSpy.mockRestore();
  });
});
