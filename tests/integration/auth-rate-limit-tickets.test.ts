import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  auditLogs,
  characterHistory,
  entityHistory,
  mcpTokens,
  mockSubscriptions,
  plans,
  rateLimit,
  scenes,
  shots,
  storedImages,
  supportChatMessages,
  supportChatSessions,
  supportTickets,
  user,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { assertWritesEnabled, isMaintenanceEnabled } from "@/lib/maintenance";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { recordConfigAudit } from "@/modules/admin/audit";
import {
  restoreLocationHistory,
  restoreTimelineHistory,
  restoreWorldRecordHistory,
  type LocationHistorySnapshot,
  type TimelineHistorySnapshot,
  type WorldRecordHistorySnapshot,
} from "@/modules/history/entity-history";
import {
  authenticateMcpBearer,
  createMcpToken,
  listMcpTokens,
  revokeMcpToken,
} from "@/modules/mcp/tokens";
import { restoreCharacterHistory } from "@/modules/story/character-history";
import { createCharacter, createLocation, listReferences } from "@/modules/story/references";
import { createStory } from "@/modules/story/service";
import {
  archiveActiveSupportSession,
  getActiveSupportSessionHistory,
  readCookieFromRequest,
  recordSupportChatExchange,
  SUPPORT_CHAT_COOKIE_NAME,
} from "@/modules/support/monitoring";
import {
  createUserTicket,
  listUserTickets,
  updateUserTicketStatus,
} from "@/modules/support/tickets";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { readTimeline } from "@/modules/timeline/service";
import { recordInput } from "@/modules/world/contracts";
import { normalizePlaceProfile } from "@/modules/world/place-contracts";
import { createWorldRecord, listWorldRecords } from "@/modules/world/service";
import { normalizeWorldProfile } from "@/modules/world/world-profile";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("auth, rate limit, maintenance, support chat/tickets, history restore, and audit logs", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  async function createUser(label: string) {
    const [row] = await setup.db
      .insert(user)
      .values({
        name: label,
        email: `${randomUUID()}@example.test`,
        emailVerified: true,
        role: "user",
      })
      .returning({ id: user.id, email: user.email });
    return row!;
  }

  async function grantStarter(userId: string) {
    const [starter] = await setup.db.select().from(plans).where(eq(plans.code, "starter"));
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: userId,
      planId: starter!.id,
      periodStart: new Date(Date.now() - 60_000),
      periodEnd: new Date(Date.now() + 600_000),
    });
  }

  async function insertStoredAsset(params: {
    ownerUserId: string;
    universeId: string;
    assetType: "image" | "audio" | "video";
    approved: boolean;
    durationMs?: number | null;
  }) {
    const mime =
      params.assetType === "audio"
        ? "audio/mpeg"
        : params.assetType === "video"
          ? "video/mp4"
          : "image/png";
    const [row] = await setup.db
      .insert(storedImages)
      .values({
        ownerUserId: params.ownerUserId,
        universeId: params.universeId,
        assetType: params.assetType,
        renderSource: "upload",
        originalName: `${params.assetType}-${randomUUID()}.${params.assetType === "audio" ? "mp3" : params.assetType === "video" ? "mp4" : "png"}`,
        title: `${params.assetType} asset`,
        mime,
        bytes: 1024,
        sha256: randomUUID().replaceAll("-", "").padEnd(64, "a").slice(0, 64),
        width: params.assetType === "audio" ? null : 256,
        height: params.assetType === "audio" ? null : 256,
        durationMs: params.durationMs ?? null,
        readyAt: new Date(),
        approvedAt: params.approved ? new Date() : null,
      })
      .returning();
    return row!;
  }

  async function seedUserASupportSession(userAId: string) {
    const created = await recordSupportChatExchange({
      userId: userAId,
      rawSessionToken: null,
      clientIp: "198.51.100.1",
      locale: "en",
      userMessage: "Private question from User A",
      assistantReply: "Private answer for User A",
      sources: [],
      status: "answered",
      responseMode: "mock",
      modelUsed: "rag-local",
      latencyMs: 12,
    });
    expect(created.newSessionToken).toBeTruthy();
    return created as { sessionId: string; newSessionToken: string };
  }

  describe("support chat session security and durability", () => {
    it("D-01: User B sending User A's support cookie must NOT read User A's authenticated session", async () => {
      const userA = await createUser("Support Owner A");
      const userB = await createUser("Support Intruder B");
      const sessionA = await seedUserASupportSession(userA.id);

      const historyAsB = await getActiveSupportSessionHistory({
        userId: userB.id,
        rawSessionToken: sessionA.newSessionToken,
      });

      expect(historyAsB.sessionId).not.toBe(sessionA.sessionId);
      expect(historyAsB.messages).toEqual([]);
    });

    it("D-01: User B sending User A's support cookie must NOT append messages to User A's authenticated session", async () => {
      const userA = await createUser("Support Owner A2");
      const userB = await createUser("Support Intruder B2");
      const sessionA = await seedUserASupportSession(userA.id);

      let caught: unknown;
      try {
        await recordSupportChatExchange({
          userId: userB.id,
          rawSessionToken: sessionA.newSessionToken,
          clientIp: "198.51.100.2",
          locale: "en",
          userMessage: "Injected message from User B",
          assistantReply: "Reply to User B",
          sources: [],
          status: "answered",
          responseMode: "mock",
          modelUsed: "rag-local",
          latencyMs: 8,
        });
      } catch (error) {
        caught = error;
      }

      const messagesInA = await setup.db
        .select({ content: supportChatMessages.content })
        .from(supportChatMessages)
        .where(eq(supportChatMessages.sessionId, sessionA.sessionId));

      expect(messagesInA.some((m) => m.content.includes("Injected message from User B"))).toBe(false);
      // Either safely rejected or redirected to a separate session owned by User B
      if (caught !== undefined) {
        expect(caught).toBeInstanceOf(ApiError);
      } else {
        expect(messagesInA).toHaveLength(2);
      }
    });

    it("D-01: User B sending User A's support cookie must NOT archive User A's authenticated session", async () => {
      const userA = await createUser("Support Owner A3");
      const userB = await createUser("Support Intruder B3");
      const sessionA = await seedUserASupportSession(userA.id);

      await archiveActiveSupportSession({
        userId: userB.id,
        rawSessionToken: sessionA.newSessionToken,
      });

      const [after] = await setup.db
        .select({ archivedAt: supportChatSessions.archivedAt })
        .from(supportChatSessions)
        .where(eq(supportChatSessions.id, sessionA.sessionId));

      expect(after?.archivedAt).toBeNull();
    });

    it("D-05: malformed kisalora_support_sid cookie is ignored safely without throwing URIError", () => {
      const req = new Request("http://127.0.0.1:3107/api/v1/support/chat", {
        headers: { cookie: `${SUPPORT_CHAT_COOKIE_NAME}=%E0%A4%A` },
      });

      expect(() => readCookieFromRequest(req, SUPPORT_CHAT_COOKIE_NAME)).not.toThrow();
      expect(readCookieFromRequest(req, SUPPORT_CHAT_COOKIE_NAME)).toBeNull();
    });

    it("D-06: persists a new support chat message after archiving when the old cookie token is re-sent", async () => {
      const owner = await createUser("Support Archive User");
      const first = await seedUserASupportSession(owner.id);

      await archiveActiveSupportSession({
        userId: owner.id,
        rawSessionToken: first.newSessionToken,
      });

      const second = await recordSupportChatExchange({
        userId: owner.id,
        rawSessionToken: first.newSessionToken,
        clientIp: "198.51.100.3",
        locale: "en",
        userMessage: "Follow-up after archiving",
        assistantReply: "Fresh session reply",
        sources: [],
        status: "answered",
        responseMode: "mock",
        modelUsed: "rag-local",
        latencyMs: 10,
      });

      expect(second.sessionId).toBeTruthy();
      expect(second.sessionId).not.toBe(first.sessionId);

      const stored = await setup.db
        .select({ content: supportChatMessages.content })
        .from(supportChatMessages)
        .where(eq(supportChatMessages.sessionId, second.sessionId));
      expect(stored.some((m) => m.content === "Follow-up after archiving")).toBe(true);
    });
  });

  describe("support tickets invariants (D-12)", () => {
    it("D-12: listUserTickets ignores or scopes foreign ticket UUID cursors without leaking ordering/timestamp", async () => {
      const userA = await createUser("Ticket Owner A");
      const userB = await createUser("Ticket Owner B");

      const base = Date.now();
      const bOlder = await createUserTicket(userB.id, {
        subject: "User B older ticket",
        category: "general",
        priority: "normal",
        body: "Older ticket body for User B.",
      });
      const aMiddle = await createUserTicket(userA.id, {
        subject: "User A private middle ticket",
        category: "billing",
        priority: "normal",
        body: "Private ticket body for User A.",
      });
      const bNewer = await createUserTicket(userB.id, {
        subject: "User B newer ticket",
        category: "technical",
        priority: "normal",
        body: "Newer ticket body for User B.",
      });

      // Deterministic ordering: bOlder < aMiddle < bNewer
      await setup.db
        .update(supportTickets)
        .set({ lastMessageAt: new Date(base - 120_000) })
        .where(eq(supportTickets.id, bOlder.id));
      await setup.db
        .update(supportTickets)
        .set({ lastMessageAt: new Date(base - 60_000) })
        .where(eq(supportTickets.id, aMiddle.id));
      await setup.db
        .update(supportTickets)
        .set({ lastMessageAt: new Date(base) })
        .where(eq(supportTickets.id, bNewer.id));

      const withNonexistent = await listUserTickets(userB.id, {
        status: "all",
        cursor: randomUUID(),
        limit: 25,
      });
      const withForeignCursor = await listUserTickets(userB.id, {
        status: "all",
        cursor: aMiddle.id,
        limit: 25,
      });

      // A foreign user's ticket UUID must be indistinguishable from a nonexistent UUID cursor.
      expect(withForeignCursor.items.map((item) => item.id)).toEqual(
        withNonexistent.items.map((item) => item.id),
      );
    });

    it("D-12: reopening a closed ticket enforces MAX_ACTIVE_TICKETS_PER_USER (20)", async () => {
      const owner = await createUser("Ticket Limit User");

      const first = await createUserTicket(owner.id, {
        subject: "Ticket to close and reopen",
        category: "general",
        priority: "normal",
        body: "Initial ticket body long enough to pass validation.",
      });
      await updateUserTicketStatus(owner.id, first.id, { action: "close" });

      // Fill all 20 active ticket slots
      for (let i = 0; i < 20; i += 1) {
        await createUserTicket(owner.id, {
          subject: `Active ticket #${i + 1}`,
          category: "general",
          priority: "normal",
          body: `Active ticket body number ${i + 1} for limit verification.`,
        });
      }

      await expect(
        updateUserTicketStatus(owner.id, first.id, { action: "reopen" }),
      ).rejects.toMatchObject({ status: 429, code: "TICKET_LIMIT_REACHED" });
    });
  });

  describe("PostgreSQL rate limiter (A-08)", () => {
    it("persists counts in PostgreSQL, blocks with 429 + Retry-After when exceeded, and resets after window expiry", async () => {
      const prevCacheBackend = process.env.CACHE_BACKEND;
      process.env.CACHE_BACKEND = "memory";
      const start = 1_700_000_000_000;
      const clock = vi.spyOn(Date, "now").mockReturnValue(start);
      const key = `test-rl:${randomUUID()}`;

      try {
        await enforceDbRateLimit({ key, max: 2, windowSeconds: 30 });
        await enforceDbRateLimit({ key, max: 2, windowSeconds: 30 });

        const [persisted] = await setup.db
          .select({ count: rateLimit.count, lastRequest: rateLimit.lastRequest })
          .from(rateLimit)
          .where(eq(rateLimit.key, key));
        expect(persisted?.count).toBe(2);
        expect(persisted?.lastRequest).toBe(start);

        clock.mockReturnValue(start + 10_000);
        await expect(
          enforceDbRateLimit({ key, max: 2, windowSeconds: 30 }),
        ).rejects.toMatchObject({
          status: 429,
          code: "RATE_LIMITED",
          retryAfter: 20,
        });

        // After the 30s window expires, counter resets cleanly to 1
        clock.mockReturnValue(start + 30_000);
        await expect(
          enforceDbRateLimit({ key, max: 2, windowSeconds: 30 }),
        ).resolves.toBeUndefined();

        const [afterReset] = await setup.db
          .select({ count: rateLimit.count, lastRequest: rateLimit.lastRequest })
          .from(rateLimit)
          .where(eq(rateLimit.key, key));
        expect(afterReset?.count).toBe(1);
        expect(afterReset?.lastRequest).toBe(start + 30_000);
      } finally {
        clock.mockRestore();
        if (prevCacheBackend === undefined) delete process.env.CACHE_BACKEND;
        else process.env.CACHE_BACKEND = prevCacheBackend;
      }
    });
  });

  describe("maintenance gate (A-07)", () => {
    it("throws 503 MAINTENANCE when gate file is CLOSED and passes when OPEN or absent", async () => {
      const prev = process.env.MAINTENANCE_GATE_FILE;
      const gateFile = join(setup.root, "maintenance.gate");

      try {
        // Absent file path env var
        delete process.env.MAINTENANCE_GATE_FILE;
        expect(await isMaintenanceEnabled()).toBe(false);
        await expect(assertWritesEnabled()).resolves.toBeUndefined();

        // Pointing to a file that does not exist yet
        process.env.MAINTENANCE_GATE_FILE = gateFile;
        expect(await isMaintenanceEnabled()).toBe(false);
        await expect(assertWritesEnabled()).resolves.toBeUndefined();

        // OPEN state allows writes
        await writeFile(gateFile, "OPEN\n", "utf8");
        expect(await isMaintenanceEnabled()).toBe(false);
        await expect(assertWritesEnabled()).resolves.toBeUndefined();

        // CLOSED state blocks writes with 503 MAINTENANCE + retryAfter: 60
        await writeFile(gateFile, "CLOSED\n", "utf8");
        expect(await isMaintenanceEnabled()).toBe(true);
        await expect(assertWritesEnabled()).rejects.toMatchObject({
          status: 503,
          code: "MAINTENANCE",
          retryAfter: 60,
        });
      } finally {
        if (prev === undefined) delete process.env.MAINTENANCE_GATE_FILE;
        else process.env.MAINTENANCE_GATE_FILE = prev;
      }
    });
  });

  describe("timeline and entity history restore invariants (D-02, D-03)", () => {
    it("D-02: restoreTimelineHistory rejects or strips wrong-type assets and shotIds from another story", async () => {
      const { account: owner, project } = await fixture(setup.db);
      await grantStarter(owner.id);

      const storyA = await createStory(owner.id, project.id, {
        title: "Story A",
        synopsis: "Target story",
        season: 1,
        episode: 1,
      });
      const storyB = await createStory(owner.id, project.id, {
        title: "Story B",
        synopsis: "Foreign story",
        season: 1,
        episode: 2,
      });

      const [foreignScene] = await setup.db
        .insert(scenes)
        .values({ storyId: storyB.id, position: 1, title: "Foreign scene" })
        .returning();
      const [foreignShot] = await setup.db
        .insert(shots)
        .values({
          sceneId: foreignScene!.id,
          position: 1,
          title: "Foreign shot",
          action: "Should not link into Story A",
          durationMs: 2000,
        })
        .returning();

      const audioAsset = await insertStoredAsset({
        ownerUserId: owner.id,
        universeId: project.id,
        assetType: "audio",
        approved: true,
        durationMs: 5000,
      });
      const imageAsset = await insertStoredAsset({
        ownerUserId: owner.id,
        universeId: project.id,
        assetType: "image",
        approved: true,
      });

      const badComposition = emptyComposition();
      // Wrong asset type: audio clip placed on video track V1
      badComposition.clips.push(createClip("V1", 0, 2000, audioAsset.id));
      // Valid image asset on V2, but linked to a shotId owned by Story B
      badComposition.clips.push({
        ...createClip("V2", 0, 2000, imageAsset.id),
        shotId: foreignShot!.id,
      });

      const badSnapshot: TimelineHistorySnapshot = {
        composition: badComposition,
        clipCount: badComposition.clips.length,
        durationMs: 2000,
      };
      const [hist] = await setup.db
        .insert(entityHistory)
        .values({
          universeId: project.id,
          entityType: "timeline",
          entityId: storyA.id,
          versionNumber: 1,
          changeType: "timeline_saved",
          summary: "Corrupted timeline snapshot",
          actorUserId: owner.id,
          snapshot: badSnapshot as unknown as Record<string, unknown>,
        })
        .returning();

      let rejected = false;
      try {
        await restoreTimelineHistory(owner.id, storyA.id, hist!.id);
      } catch (error) {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
          rejected = true;
        } else {
          throw error;
        }
      }

      if (!rejected) {
        const persisted = await readTimeline(owner.id, storyA.id);
        const hasAudioOnVideo = persisted.composition.clips.some(
          (clip) => clip.trackId.startsWith("V") && clip.assetId === audioAsset.id,
        );
        const hasForeignShot = persisted.composition.clips.some(
          (clip) => clip.shotId === foreignShot!.id,
        );
        expect(hasAudioOnVideo).toBe(false);
        expect(hasForeignShot).toBe(false);
      }
    });

    it("D-03: restoreLocationHistory rejects or strips unapproved images and wrong-type audio assets", async () => {
      const { account: owner, project } = await fixture(setup.db);
      await grantStarter(owner.id);

      const unapprovedImg = await insertStoredAsset({
        ownerUserId: owner.id,
        universeId: project.id,
        assetType: "image",
        approved: false,
      });
      const audioAsset = await insertStoredAsset({
        ownerUserId: owner.id,
        universeId: project.id,
        assetType: "audio",
        approved: true,
        durationMs: 4000,
      });

      const loc = await createLocation(owner.id, project.id, {
        name: "Sanctuary",
        description: "Baseline description",
        imageId: null,
        details: {},
      });

      const badSnap: LocationHistorySnapshot = {
        name: "Sanctuary",
        description: "Restored with invalid refs",
        imageId: unapprovedImg.id,
        details: { referenceImageIds: [unapprovedImg.id, audioAsset.id] },
        placeProfile: normalizePlaceProfile({}),
      };
      const [hist] = await setup.db
        .insert(entityHistory)
        .values({
          universeId: project.id,
          entityType: "location",
          entityId: loc.id,
          versionNumber: 99,
          changeType: "edited",
          summary: "Invalid refs snapshot",
          actorUserId: owner.id,
          snapshot: badSnap as unknown as Record<string, unknown>,
        })
        .returning();

      let rejected = false;
      try {
        await restoreLocationHistory(owner.id, loc.id, hist!.id);
      } catch (error) {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
          rejected = true;
        } else {
          throw error;
        }
      }

      if (!rejected) {
        const refs = await listReferences(owner.id, project.id);
        const restored = refs.locations.find((item) => item.id === loc.id)!;
        expect(restored.imageId).toBeNull();
        expect(restored.details.referenceImageIds ?? []).not.toContain(unapprovedImg.id);
        expect(restored.details.referenceImageIds ?? []).not.toContain(audioAsset.id);
      }
    });

    it("D-03: restoreWorldRecordHistory rejects or strips unapproved images and wrong-type audio assets", async () => {
      const { account: owner, project } = await fixture(setup.db);
      await grantStarter(owner.id);

      const unapprovedImg = await insertStoredAsset({
        ownerUserId: owner.id,
        universeId: project.id,
        assetType: "image",
        approved: false,
      });
      const audioAsset = await insertStoredAsset({
        ownerUserId: owner.id,
        universeId: project.id,
        assetType: "audio",
        approved: true,
        durationMs: 4000,
      });

      const rec = await createWorldRecord(
        owner.id,
        project.id,
        recordInput.parse({
          kind: "style",
          title: "Ink Wash",
          description: "Baseline style",
        }),
      );

      const badSnap: WorldRecordHistorySnapshot = {
        kind: "style",
        title: "Ink Wash",
        description: "Restored with invalid refs",
        referenceId: unapprovedImg.id,
        details: { referenceImageIds: [unapprovedImg.id, audioAsset.id] },
        profile: normalizeWorldProfile({}, "style"),
        archived: false,
      };
      const [hist] = await setup.db
        .insert(entityHistory)
        .values({
          universeId: project.id,
          entityType: "world_record",
          entityId: rec.id,
          versionNumber: 99,
          changeType: "edited",
          summary: "Invalid refs snapshot",
          actorUserId: owner.id,
          snapshot: badSnap as unknown as Record<string, unknown>,
        })
        .returning();

      let rejected = false;
      try {
        await restoreWorldRecordHistory(owner.id, rec.id, hist!.id);
      } catch (error) {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
          rejected = true;
        } else {
          throw error;
        }
      }

      if (!rejected) {
        const records = await listWorldRecords(owner.id, project.id);
        const restored = records.find((item) => item.id === rec.id)!;
        expect(restored.versions[0]?.referenceId).toBeNull();
        expect(restored.versions[0]?.details.referenceImageIds ?? []).not.toContain(unapprovedImg.id);
        expect(restored.versions[0]?.details.referenceImageIds ?? []).not.toContain(audioAsset.id);
      }
    });

    it("D-03: restoreCharacterHistory rejects or strips unapproved images and wrong-type audio assets", async () => {
      const { account: owner, project } = await fixture(setup.db);
      await grantStarter(owner.id);

      const unapprovedImg = await insertStoredAsset({
        ownerUserId: owner.id,
        universeId: project.id,
        assetType: "image",
        approved: false,
      });
      const audioAsset = await insertStoredAsset({
        ownerUserId: owner.id,
        universeId: project.id,
        assetType: "audio",
        approved: true,
        durationMs: 4000,
      });

      const hero = await createCharacter(owner.id, project.id, {
        name: "Sora",
        label: "",
        identity: "Guide",
        appearance: "",
        imageId: null,
        profile: {},
      });

      const [hist] = await setup.db
        .insert(characterHistory)
        .values({
          characterId: hero.id,
          versionNumber: 99,
          changeType: "profile_edited",
          summary: "Invalid refs snapshot",
          actorUserId: owner.id,
          snapshot: {
            identity: "Guide",
            appearance: "",
            imageId: unapprovedImg.id,
            profile: { referenceImageIds: [unapprovedImg.id, audioAsset.id] },
            persona: {},
            slots: [],
          },
        })
        .returning();

      let rejected = false;
      try {
        await restoreCharacterHistory(owner.id, hero.id, hist!.id);
      } catch (error) {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
          rejected = true;
        } else {
          throw error;
        }
      }

      if (!rejected) {
        const refs = await listReferences(owner.id, project.id);
        const restored = refs.characters.find((item) => item.id === hero.id)!;
        expect(restored.imageId).toBeNull();
        expect(restored.profile.referenceImageIds ?? []).not.toContain(unapprovedImg.id);
        expect(restored.profile.referenceImageIds ?? []).not.toContain(audioAsset.id);
      }
    });
  });

  describe("audit log redaction (D-09)", () => {
    it("D-09: recordConfigAudit redacts nested secret keys before persisting to audit_logs", async () => {
      const actor = await createUser("Audit Admin");
      const entityId = randomUUID();

      await setup.db.transaction(async (tx) => {
        await recordConfigAudit(tx, {
          actorUserId: actor.id,
          action: "provider.config.updated",
          entityType: "provider_config",
          entityId,
          before: { token: "tok-before-secret", nested: { password: "pw-deep-secret" } },
          after: { apiKey: "sk-live-secret", enabled: true },
          summary: "Updated provider key",
        });
      });

      const [row] = await setup.db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.entityId, entityId));

      expect(row).toBeDefined();
      const serialized = JSON.stringify(row!.details);
      expect(serialized).toContain("enabled");
      expect(serialized).not.toContain("sk-live-secret");
      expect(serialized).not.toContain("tok-before-secret");
      expect(serialized).not.toContain("pw-deep-secret");
    });
  });

  describe("MCP token revoke consistency (A-04)", () => {
    it("A-04: soft-revokes MCP tokens so revokedAt persists in DB and listMcpTokens while bearer auth rejects", async () => {
      const owner = await createUser("MCP Token Owner");
      const created = await createMcpToken(owner.id, {
        name: "Revoke Consistency Token",
        scopes: ["read"],
        expiresInDays: 7,
      });

      const beforeList = await listMcpTokens(owner.id);
      expect(beforeList.find((t) => t.id === created.summary.id)?.revokedAt).toBeNull();

      const revoked = await revokeMcpToken(owner.id, created.summary.id);
      expect(revoked.id).toBe(created.summary.id);
      expect(Number.isNaN(Date.parse(revoked.revokedAt))).toBe(false);

      const dbRows = await setup.db
        .select()
        .from(mcpTokens)
        .where(eq(mcpTokens.id, created.summary.id));
      expect(dbRows).toHaveLength(1);
      expect(dbRows[0]?.revokedAt).not.toBeNull();

      const afterList = await listMcpTokens(owner.id);
      expect(afterList.find((t) => t.id === created.summary.id)?.revokedAt).not.toBeNull();

      // Bearer auth rejects the revoked token immediately with 401.
      await expect(authenticateMcpBearer(`Bearer ${created.token}`)).rejects.toMatchObject({
        status: 401,
      });
    });
  });

  describe("Phase 3 hardening (B-24, B-35, B-36)", () => {
    it("B-35: mints a fresh server-generated token when guest sends an unknown session cookie", async () => {
      const attackerToken = "attacker-supplied-fixation-token-12345";
      const saved = await recordSupportChatExchange({
        userId: null,
        rawSessionToken: attackerToken,
        clientIp: "203.0.113.55",
        locale: "en",
        userMessage: "Hello guest",
        assistantReply: "Hi there!",
        sources: [],
        status: "answered",
        responseMode: "mock",
        modelUsed: "rag-local",
        latencyMs: 5,
      });
      expect(saved.newSessionToken).toBeTruthy();
      expect(saved.newSessionToken).not.toBe(attackerToken);

      const { hashSupportToken } = await import("@/modules/support/monitoring");
      const [row] = await setup.db
        .select({ hash: supportChatSessions.sessionTokenHash })
        .from(supportChatSessions)
        .where(eq(supportChatSessions.id, saved.sessionId));
      expect(row?.hash).not.toBe(hashSupportToken(attackerToken));
      expect(row?.hash).toBe(hashSupportToken(saved.newSessionToken!));
    });

    it("B-24: prunes expired rate_limits rows while keeping recent rows", async () => {
      const { pruneExpiredRateLimits } = await import("@/lib/rate-limit");
      const { rateLimit } = await import("@/db/schema");
      const nowMs = Date.now();
      const oldKey = `prune-old-${crypto.randomUUID()}`;
      const freshKey = `prune-fresh-${crypto.randomUUID()}`;
      await setup.db.insert(rateLimit).values([
        { key: oldKey, count: 1, lastRequest: nowMs - 48 * 3_600_000 },
        { key: freshKey, count: 1, lastRequest: nowMs - 1_000 },
      ]);

      const removed = await pruneExpiredRateLimits(24 * 3_600_000, nowMs);
      expect(removed).toBeGreaterThanOrEqual(1);

      const remaining = await setup.db.select({ key: rateLimit.key }).from(rateLimit);
      expect(remaining.some((r) => r.key === oldKey)).toBe(false);
      expect(remaining.some((r) => r.key === freshKey)).toBe(true);
    });

    it("B-36: records an audit_logs entry when an admin adds an internal ticket note", async () => {
      const creator = await createUser("Audit Ticket User");
      const [admin] = await setup.db
        .insert(user)
        .values({ name: "Audit Admin", email: `audit-admin-${crypto.randomUUID()}@example.test`, emailVerified: true, role: "admin" })
        .returning({ id: user.id });
      const { createUserTicket, replyToAdminTicket } = await import("@/modules/support/tickets");
      const { auditLogs } = await import("@/db/schema");
      const ticket = await createUserTicket(creator.id, {
        subject: "Need billing help",
        category: "billing",
        priority: "normal",
        body: "Please check my invoice.",
      });

      await replyToAdminTicket(admin!.id, ticket.id, {
        body: "Internal investigation note.",
        internalNote: true,
      });

      const logs = await setup.db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.entityId, ticket.id));
      expect(logs.some((l) => l.action === "support_ticket.internal_note")).toBe(true);
    });

    it("IT3-09: serializes concurrent replies at the 200-message cap and against admin close using FOR UPDATE", async () => {
      const creator = await createUser("Race Ticket User");
      const [admin] = await setup.db
        .insert(user)
        .values({ name: "Race Admin", email: `race-admin-${crypto.randomUUID()}@example.test`, emailVerified: true, role: "admin" })
        .returning({ id: user.id });
      const { createUserTicket, replyToUserTicket, updateAdminTicket } = await import("@/modules/support/tickets");

      const capped = await createUserTicket(creator.id, {
        subject: "Message cap concurrency",
        category: "technical",
        priority: "normal",
        body: "Initial message before cap test.",
      });
      await setup.db.update(supportTickets).set({ messageCount: 199 }).where(eq(supportTickets.id, capped.id));

      const results = await Promise.allSettled([
        replyToUserTicket(creator.id, capped.id, { body: "Concurrent reply A" }),
        replyToUserTicket(creator.id, capped.id, { body: "Concurrent reply B" }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((r) => r.status === "rejected")).toMatchObject([
        { reason: { status: 429, code: "TICKET_MESSAGE_LIMIT" } },
      ]);
      const [afterCap] = await setup.db.select({ messageCount: supportTickets.messageCount })
        .from(supportTickets).where(eq(supportTickets.id, capped.id));
      expect(afterCap?.messageCount).toBe(200);

      // Concurrent user reply vs admin close must either close cleanly or reject the reply as closed without reopening
      const closeRace = await createUserTicket(creator.id, {
        subject: "Close vs reply race",
        category: "general",
        priority: "normal",
        body: "Testing close serialization.",
      });
      const closeResults = await Promise.allSettled([
        updateAdminTicket(admin!.id, closeRace.id, { status: "closed" }),
        replyToUserTicket(creator.id, closeRace.id, { body: "Reply racing with close" }),
      ]);
      expect(closeResults[0]?.status).toBe("fulfilled");
      const [afterClose] = await setup.db.select({ status: supportTickets.status })
        .from(supportTickets).where(eq(supportTickets.id, closeRace.id));
      expect(afterClose?.status).toBe("closed");
    });
  });
});
