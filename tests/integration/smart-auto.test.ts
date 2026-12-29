import { describe, expect, it } from "vitest";
import { smartAutoInput, smartAutoSurfaces } from "@/modules/ai/smart-auto";
import { afterAll, beforeAll, vi } from "vitest";
import type { Database } from "@/db/connect";
import { universes, user } from "@/db/schema";
import { resolveSmartAuto } from "@/modules/ai/smart-auto";
import { startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("smart-auto schema, aspect ratio, tone & model resolution (TEST-P1-2)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let ownerId: string;
  let universeId: string;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    const [u] = await setup.db
      .insert(user)
      .values({ name: "Auto Owner", email: "smart-auto@example.test", role: "user", emailVerified: true })
      .returning({ id: user.id });
    ownerId = u!.id;
    const [uni] = await setup.db
      .insert(universes)
      .values({ ownerUserId: ownerId, name: "Neon Jakarta", description: "Rainy cyberpunk alley", genre: "Cyberpunk", projectLanguage: "id" })
      .returning({ id: universes.id });
    universeId = uni!.id;
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("validates strict smartAutoInput across all 10 surfaces and rejects oversized or extra fields", () => {
    for (const surface of smartAutoSurfaces) {
      expect(smartAutoInput.safeParse({ surface }).success).toBe(true);
    }
    expect(smartAutoInput.safeParse({ surface: "image", intentText: "x".repeat(1001) }).success).toBe(false);
    expect(smartAutoInput.safeParse({ surface: "image", unknownKey: 1 }).success).toBe(false);
  });

  it("infers platform aspect ratio, bilingual tone, and returns 404 for unknown universe", async () => {
    const tiktok = await resolveSmartAuto(ownerId, universeId, {
      surface: "trailer",
      targetPlatform: "tiktok",
      intentText: "kejar cepat penuh aksi",
      locale: "id",
    });
    expect(tiktok.aspectRatio).toBe("9:16");
    expect(tiktok.tone).toBe("cyberpunk");
    expect(tiktok.trailerPreset).toBe("higgsfield_hype");
    expect(tiktok.rationale).toContain("Mode Otomatis");

    const horror = await resolveSmartAuto(ownerId, universeId, {
      surface: "image",
      targetPlatform: "square",
      intentText: "hantu seram di lorong gelap",
      locale: "en",
    });
    expect(horror.aspectRatio).toBe("1:1");
    expect(horror.tone).toBe("horror");

    await expect(
      resolveSmartAuto(ownerId, "00000000-0000-4000-8000-000000000099", {
        surface: "image",
        intentText: "",
        locale: "en",
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});
