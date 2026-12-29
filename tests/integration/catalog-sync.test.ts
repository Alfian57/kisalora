import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { generationModelCatalog } from "@/db/schema";
import { syncProviderModelCatalog } from "@/modules/generation/catalog-sync";
import { startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

describe("catalog-sync DB synchronization & admin overrides (TEST-P1-4)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let db: Database;

  beforeAll(async () => {
    setup = await startTestDatabase();
    db = setup.db;
  });

  afterAll(async () => {
    await setup?.close();
  });

  it("inserts missing models, updates existing models, skips admin_override, and deactivates retired codes", async () => {
    // Seed a retired legacy model that should be deactivated
    await db
      .insert(generationModelCatalog)
      .values({
        code: "legacy-retired-model",
        version: 1,
        active: true,
        enabled: true,
        credits: 5,
        kind: "image",
        displayName: "Legacy Retired",
        provider: "mock",
        endpoint: "legacy/endpoint",
        tier: "draft",
        estimatedCostMicroUsd: 1000,
        capabilities: {},
        sortOrder: 999,
      })
      .onConflictDoNothing();

    // First sync populates active registry and deactivates retired model
    const first = await syncProviderModelCatalog(db, new Date("2026-06-01T00:00:00.000Z"));
    expect(first.syncedCount).toBeGreaterThan(10);
    expect(first.updatedCount).toBe(first.syncedCount);

    const [retired] = await db
      .select({ active: generationModelCatalog.active, enabled: generationModelCatalog.enabled })
      .from(generationModelCatalog)
      .where(eq(generationModelCatalog.code, "legacy-retired-model"));
    expect(retired).toEqual({ active: false, enabled: false });

    // Mark one model as admin_override with custom credits
    await db
      .update(generationModelCatalog)
      .set({
        credits: 99,
        capabilities: { syncSource: "admin_override" },
      })
      .where(eq(generationModelCatalog.code, "image-draft"));

    const second = await syncProviderModelCatalog(db, new Date("2026-06-02T00:00:00.000Z"));
    expect(second.skippedCount).toBeGreaterThanOrEqual(1);

    const [overridden] = await db
      .select({ credits: generationModelCatalog.credits })
      .from(generationModelCatalog)
      .where(eq(generationModelCatalog.code, "image-draft"));
    expect(overridden?.credits).toBe(99);
  });
});
