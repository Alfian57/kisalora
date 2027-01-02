import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { creditReservations, storedImages, universeMembers, user } from "@/db/schema";
import { generateCharacterReferenceSlot, selectCharacterImageModel } from "@/modules/generation/character-slot";
import type { PublicModelEntry } from "@/modules/generation/service";
import { createCharacter } from "@/modules/story/references";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("character slot generation model selection, idempotency, and authorization (B-8, B-16)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("B-16: selects an eligible plan model when Explorer has approved references", () => {
    const models = [
      { code: "image-draft", kind: "image", capabilities: { minReferences: 0, maxReferences: 0 } },
      { code: "image-wan-standard", kind: "image", capabilities: { minReferences: 0, maxReferences: 9 } },
      { code: "image-reference", kind: "image", capabilities: { minReferences: 1, maxReferences: 14 } },
    ] as unknown as PublicModelEntry[];

    expect(selectCharacterImageModel(models, ["image-draft", "image-wan-standard"], 1).code).toBe("image-wan-standard");
    expect(selectCharacterImageModel(models, ["image-draft"], 1).code).toBe("image-draft");
    expect(selectCharacterImageModel(models, ["image-draft", "image-reference"], 1).code).toBe("image-reference");
    expect(() => selectCharacterImageModel(models, ["llm-qwen-flash"], 0)).toThrow();
  });

  it("B-8: enforces owner-only access and idempotent slot generation without double-billing", async () => {
    const { account: owner, project } = await fixture(setup.db);
    const [collab] = await setup.db
      .insert(user)
      .values({ name: "Editor", email: `slot-editor-${randomUUID()}@example.test`, emailVerified: true, role: "user" })
      .returning({ id: user.id });
    await setup.db.insert(universeMembers).values({
      universeId: project.id, userId: collab!.id, role: "editor", invitedBy: owner.id,
    });

    const [anchor] = await setup.db.insert(storedImages).values({
      ownerUserId: owner.id,
      universeId: project.id,
      assetType: "image",
      originalName: "anchor.png",
      mime: "image/png",
      bytes: 1024,
      sha256: "b".repeat(64),
      width: 64,
      height: 64,
      readyAt: new Date(),
      approvedAt: new Date(),
    }).returning({ id: storedImages.id });

    const char = await createCharacter(owner.id, project.id, {
      name: "Lyra",
      identity: "Scout",
      appearance: "Silver cloak",
      imageId: anchor!.id,
    });

    // Collaborator cannot trigger AI generation on owner's budget
    await expect(
      generateCharacterReferenceSlot(setup.db, collab!.id, {
        versionId: char.versionId,
        slot: "masterSheet",
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 404 });

    // Owner on Explorer with an approved reference succeeds (no 403), supports max-length 128-char keys, and retries are idempotent
    const idemKey = `long-key-${"a".repeat(119)}`;
    expect(idemKey).toHaveLength(128);
    const first = await generateCharacterReferenceSlot(setup.db, owner.id, {
      versionId: char.versionId,
      slot: "masterSheet",
      idempotencyKey: idemKey,
    });
    const second = await generateCharacterReferenceSlot(setup.db, owner.id, {
      versionId: char.versionId,
      slot: "masterSheet",
      idempotencyKey: idemKey,
    });
    expect(second.jobId).toBe(first.jobId);
    expect(first.modelCode).not.toBe("image-reference");

    const reservations = await setup.db
      .select()
      .from(creditReservations)
      .where(and(eq(creditReservations.ownerUserId, owner.id), eq(creditReservations.jobId, first.jobId)));
    expect(reservations).toHaveLength(1);
  });

  it("IT2-11: auto-acknowledges soft preflight warnings (e.g. fantasy scar/bloody keywords) in generateCharacterReferenceSlot", async () => {
    const { account: owner, project } = await fixture(setup.db);
    const char = await createCharacter(owner.id, project.id, {
      name: "Varek",
      identity: "Mercenary knight",
      appearance: "Long scar across cheek carrying a bloody sword after battle",
      imageId: null,
    });

    const job = await generateCharacterReferenceSlot(setup.db, owner.id, {
      versionId: char.versionId,
      slot: "masterSheet",
      idempotencyKey: randomUUID(),
    });
    expect(job.status).toBe("QUEUED");
  });
});
