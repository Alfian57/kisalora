import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  assetDependencies,
  characters,
  dialogueLines,
  generationModelCatalog,
  scenes,
  shots,
  storedImages,
  stories,
} from "@/db/schema";
import { commitAssetBuffer } from "@/modules/asset/storage";
import { grantCredit } from "@/modules/credit/ledger";
import { modelRegistry } from "@/modules/generation/model-registry";
import { renderMockVideo, renderMockVoice } from "@/modules/generation/mock-media";
import { createQuote, submitJob } from "@/modules/generation/service";
import { processGeneration } from "@/modules/generation/worker";
import {
  approveVoiceProfileVersion,
  createVoiceProfile,
  createVoiceProfileVersion,
  generateDialogueAudio,
  listVoiceProfiles,
  quoteDialogueAudio,
} from "@/modules/voice/service";
import { fixture, grantPlan, startTestDatabase } from "./database";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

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

describe("Voice Profiles, Direct Dialogue TTS Auto-Link, and AI Lip Sync Integration", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    await setup.db.insert(generationModelCatalog).values(
      modelRegistry.map((m) => ({
        code: m.code,
        version: m.version,
        active: true,
        enabled: true,
        credits: m.credits,
        kind: m.kind,
        displayName: m.displayName,
        provider: m.provider,
        endpoint: m.endpoint,
        tier: m.tier,
        estimatedCostMicroUsd: m.estimatedCostMicroUsd,
        capabilities: m.capabilities,
        sortOrder: m.sortOrder,
      })),
    ).onConflictDoNothing();
  });

  afterAll(async () => {
    await setup.close();
  });

  it("manages versioned voice profiles, generates dialogue TTS, auto-links audioId, and runs mock Lip Sync with provenance", async () => {
    const { account, project } = await fixture(setup.db);
    await grantPlan(setup.db, account.id, "creator");
    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, account.id, "SUBSCRIPTION", `sub-voice-${account.id}`, 500, null, "mock");
    });

    const [hero] = await setup.db
      .insert(characters)
      .values({ universeId: project.id, name: "Elara" })
      .returning();

    // 1. Voice profile CRUD & version approval
    const vp = await createVoiceProfile(account.id, project.id, {
      name: "Elara Warm",
      code: "elara-warm",
      providerVoiceId: "Rachel",
      language: "en",
      style: "calm",
      pace: "normal",
      pitch: "normal",
      notes: "Warm storyteller tone",
      characterId: hero!.id,
    });
    const v2 = await createVoiceProfileVersion(account.id, vp.id, {
      providerVoiceId: "Charlotte",
      language: "en",
      style: "focused",
      pace: "slow",
      pitch: "normal",
      notes: "Measured cadence",
      approveImmediately: false,
    });
    expect(v2.version).toBe(2);
    await approveVoiceProfileVersion(account.id, v2.id);

    const listed = await listVoiceProfiles(account.id, project.id);
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]?.activeVersionId).toBe(v2.id);

    // 2. Direct Dialogue TTS -> processGeneration -> auto-links dialogueLines.audioId!
    const [story] = await setup.db
      .insert(stories)
      .values({ universeId: project.id, title: "Pilot", language: "en" })
      .returning();
    const [scene] = await setup.db
      .insert(scenes)
      .values({ storyId: story!.id, position: 1, title: "Opening" })
      .returning();
    const [shot] = await setup.db
      .insert(shots)
      .values({ sceneId: scene!.id, position: 1, title: "Shot 1", action: "Elara speaks", durationMs: 5000 })
      .returning();
    const [line] = await setup.db
      .insert(dialogueLines)
      .values({
        storyId: story!.id,
        shotId: shot!.id,
        speaker: "Elara",
        text: "The archive remembers every lantern we ever lit.",
        spokenLanguage: "en",
        voiceProfileCode: "elara-warm",
        voiceProfileVersion: 2,
        voiceProfileVersionId: v2.id,
        startMs: 0,
        endMs: 4500,
      })
      .returning();

    const pinnedQuote = await quoteDialogueAudio(account.id, line.id, {});
    expect(pinnedQuote.voiceProfileCode).toBe("Charlotte");
    expect(pinnedQuote.warnings).toEqual([]);
    await expect(createQuote(setup.db, account.id, {
      universeId: project.id, shotId: shot.id, kind: "audio", modelCode: "voice-en",
      referenceVersionIds: [],
      parameters: { text: line.text, language: "en", dialogueId: line.id, dialogueRevision: line.revision, voiceProfileCode: "Rachel" },
    })).rejects.toMatchObject({ code: "VOICE_VERSION_UNAVAILABLE" });

    const [overlong] = await setup.db.insert(dialogueLines).values({
      storyId: story.id, shotId: shot.id, speaker: "Elara", text: line.text,
      spokenLanguage: "en", voiceProfileCode: "elara-warm", voiceProfileVersion: 2, voiceProfileVersionId: v2.id,
      startMs: 0, endMs: 500,
    }).returning();
    const timingQuote = await quoteDialogueAudio(account.id, overlong.id, {});
    expect(timingQuote.warnings.map((warning) => warning.code)).toContain("dialogueTiming");
    await expect(submitJob(setup.db, account.id, {
      quoteId: timingQuote.quoteId, acknowledgedWarningIds: [],
    }, randomUUID())).rejects.toMatchObject({ code: "CONTINUITY_WARNING" });
    await setup.db.update(dialogueLines).set({ revision: overlong.revision + 1 }).where(eq(dialogueLines.id, overlong.id));
    await expect(submitJob(setup.db, account.id, {
      quoteId: timingQuote.quoteId, acknowledgedWarningIds: timingQuote.warnings.map((warning) => warning.id),
    }, randomUUID())).rejects.toMatchObject({ code: "QUOTE_EXPIRED" });

    const ttsAccepted = await generateDialogueAudio(account.id, line!.id, `tts-${randomUUID()}`, {});
    expect(ttsAccepted.status).toBe("QUEUED");
    await processGeneration(setup.db, ttsAccepted.jobId);

    const [updatedLine] = await setup.db.select().from(dialogueLines).where(eq(dialogueLines.id, line!.id));
    expect(updatedLine?.audioId).toBeTruthy();
    expect(updatedLine?.revision).toBe(line!.revision + 1);

    // Select v1 while v2 is active, then change the line while the old job waits.
    await setup.db.update(dialogueLines).set({ voiceProfileVersion: 1, voiceProfileVersionId: null,
      revision: updatedLine!.revision + 1 }).where(eq(dialogueLines.id, line!.id));
    const stale = await generateDialogueAudio(account.id, line!.id, `tts-stale-${randomUUID()}`, {});
    expect(stale.voiceProfileCode).toBe("Rachel");
    await setup.db.update(dialogueLines).set({ revision: updatedLine!.revision + 2 }).where(eq(dialogueLines.id, line!.id));
    await processGeneration(setup.db, stale.jobId);
    const [preserved] = await setup.db.select().from(dialogueLines).where(eq(dialogueLines.id, line!.id));
    expect(preserved?.audioId).toBe(updatedLine?.audioId);

    // 3. AI Lip Sync (video-lipsync) using a mock video + generated dialogue audio!
    const tmpImg = join(tmpdir(), `lipsync-src-${randomUUID()}.png`);
    const tmpVid = join(tmpdir(), `lipsync-src-${randomUUID()}.mp4`);
    const tmpAud = join(tmpdir(), `lipsync-aud-${randomUUID()}.mp3`);
    try {
      await sharp({
        create: { width: 128, height: 72, channels: 3, background: { r: 24, g: 72, b: 48 } },
      })
        .png()
        .toFile(tmpImg);
      await renderMockVideo(tmpImg, 4, tmpVid);
      await renderMockVoice(2, tmpAud);
      const vidBuf = await readFile(tmpVid);

      const uploadedVideoId = randomUUID();
      await setup.db.insert(storedImages).values({
        id: uploadedVideoId,
        ownerUserId: account.id,
        universeId: project.id,
        assetType: "video",
        originalName: "uploaded-source-clip.mp4",
        mime: "video/mp4",
        bytes: vidBuf.length,
        sha256: "d".repeat(64),
        width: 1280,
        height: 720,
        durationMs: 4000,
        readyAt: new Date(),
        approvedAt: new Date(),
      });
      await commitAssetBuffer(account.id, project.id, "video", uploadedVideoId, vidBuf, "video/mp4");

      // Non-synthetic / user-uploaded video must be rejected by Lip Sync provenance policy.
      await expect(
        createQuote(setup.db, account.id, {
          universeId: project.id,
          shotId: shot!.id,
          modelCode: "video-lipsync",
          kind: "video",
          parameters: {
            videoReferenceId: uploadedVideoId,
            audioReferenceId: updatedLine!.audioId!,
            title: "Blocked Non-Synthetic Lip Sync",
          },
          referenceVersionIds: [],
        }),
      ).rejects.toMatchObject({ status: 422, code: "CONTENT_POLICY_VIOLATION" });

      // Generate a Kisalora synthetic video clip (which carries verified MOCK_SYNTHETIC_POLICY provenance).
      const syntheticImgQuote = await createQuote(setup.db, account.id, {
        universeId: project.id,
        modelCode: "image-draft",
        kind: "image",
        parameters: { prompt: "Kisalora animated character speaking calmly" },
        referenceVersionIds: [],
      });
      const syntheticImgJob = await submitJob(
        setup.db,
        account.id,
        { quoteId: syntheticImgQuote.quoteId, acknowledgedWarningIds: [] },
        `lipsync-ref-img-${randomUUID()}`,
      );
      await processGeneration(setup.db, syntheticImgJob.jobId);
      const [syntheticImg] = await setup.db
        .select({ id: storedImages.id })
        .from(storedImages)
        .where(eq(storedImages.generationJobId, syntheticImgJob.jobId));
      await setup.db
        .update(storedImages)
        .set({ approvedAt: new Date() })
        .where(eq(storedImages.id, syntheticImg!.id));

      const syntheticVidQuote = await createQuote(setup.db, account.id, {
        universeId: project.id,
        modelCode: "video-preview-4s",
        kind: "video",
        parameters: { prompt: "Kisalora animated character talking softly", durationSeconds: 4 },
        referenceVersionIds: [syntheticImg!.id],
      });
      const syntheticVidJob = await submitJob(
        setup.db,
        account.id,
        { quoteId: syntheticVidQuote.quoteId, acknowledgedWarningIds: syntheticVidQuote.warnings.map((w) => w.id) },
        `lipsync-ref-vid-${randomUUID()}`,
      );
      await processGeneration(setup.db, syntheticVidJob.jobId);
      const [syntheticVid] = await setup.db
        .select({ id: storedImages.id })
        .from(storedImages)
        .where(eq(storedImages.generationJobId, syntheticVidJob.jobId));
      const videoAssetId = syntheticVid!.id;
      await setup.db
        .update(storedImages)
        .set({ approvedAt: new Date() })
        .where(eq(storedImages.id, videoAssetId));

      const lipQuote = await createQuote(setup.db, account.id, {
        universeId: project.id,
        shotId: shot!.id,
        modelCode: "video-lipsync",
        kind: "video",
        parameters: {
          videoReferenceId: videoAssetId,
          audioReferenceId: updatedLine!.audioId!,
          title: "Lip Sync Take",
        },
        referenceVersionIds: [],
      });
      expect(lipQuote.creditAmount).toBe(70);

      const lipAccepted = await submitJob(
        setup.db,
        account.id,
        { quoteId: lipQuote.quoteId, acknowledgedWarningIds: lipQuote.warnings.map((w) => w.id) },
        `lipsync-${randomUUID()}`,
      );
      await processGeneration(setup.db, lipAccepted.jobId);

      const [lipAsset] = await setup.db
        .select()
        .from(storedImages)
        .where(eq(storedImages.generationJobId, lipAccepted.jobId));
      expect(lipAsset?.readyAt).not.toBeNull();
      expect(lipAsset?.assetType).toBe("video");

      // Provenance graph recorded both video_to_lipsync and audio_to_lipsync!
      const deps = await setup.db
        .select()
        .from(assetDependencies)
        .where(eq(assetDependencies.targetAssetId, lipAsset!.id));
      const relations = deps.map((d) => d.relation).sort();
      expect(relations).toEqual(["audio_to_lipsync", "video_to_lipsync"]);
    } finally {
      await Promise.allSettled([
        rm(tmpImg, { force: true }),
        rm(tmpVid, { force: true }),
        rm(tmpAud, { force: true }),
      ]);
    }
  });

  it("IT2-06 & IT2-12: auto-links dialogue audioId when pronunciation lexicon rewrites text and respects plan allowedModelCodes", async () => {
    const { db } = setup;
    const { plans, mockSubscriptions, universes } = await import("@/db/schema");
    const { account, project } = await fixture(db);
    await grantPlan(db, account.id, "creator");
    await db.transaction(async (tx) => {
      await grantCredit(tx, account.id, "SUBSCRIPTION", `sub-lex-${account.id}`, 200, null, "mock");
    });
    await db.update(universes).set({
      creativeConfig: {
        pronunciationLexicon: [{ term: "Kisalora", phonetic: "Kee-sah-loh-rah" }],
      },
    }).where(eq(universes.id, project.id));

    const [story] = await db.insert(stories).values({ universeId: project.id, title: "Lexicon Ep", language: "en" }).returning();
    const [scene] = await db.insert(scenes).values({ storyId: story!.id, title: "Intro", position: 1 }).returning();
    const [shot] = await db.insert(shots).values({
      sceneId: scene!.id,
      title: "Greeting",
      action: "Says brand name",
      durationMs: 6000,
      position: 1,
    }).returning();
    const [line] = await db.insert(dialogueLines).values({
      storyId: story!.id,
      shotId: shot!.id,
      speaker: "Narrator",
      text: "Welcome to Kisalora today.",
      spokenLanguage: "en",
      startMs: 500,
      endMs: 3500,
      voiceProfileCode: "Rachel",
      voiceProfileVersion: 1,
      revision: 1,
    }).returning();

    // IT2-06: TTS rewrites "Kisalora" -> "Kee-sah-loh-rah" in quote, yet auto-link MUST still match original dialogueLines.text!
    const accepted = await generateDialogueAudio(account.id, line!.id, `lex-tts-${randomUUID()}`, {});
    await processGeneration(db, accepted.jobId);
    const [linked] = await db.select().from(dialogueLines).where(eq(dialogueLines.id, line!.id));
    expect(linked?.audioId).toBeTruthy();

    // IT2-12: when plan restricts allowedModelCodes to ["voice-flash"], quoteDialogueAudio picks voice-flash
    const [sub] = await db.select().from(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, account.id));
    const [plan] = await db.select().from(plans).where(eq(plans.id, sub!.planId));
    const prevLimits = plan!.limits;
    await db.update(plans).set({
      limits: { ...prevLimits, allowedModelCodes: ["voice-flash"] },
    }).where(eq(plans.id, plan!.id));
    try {
      const restrictedQuote = await quoteDialogueAudio(account.id, line!.id, { quoteOnly: true });
      expect(restrictedQuote.modelCode).toBe("voice-flash");
    } finally {
      await db.update(plans).set({ limits: prevLimits }).where(eq(plans.id, plan!.id));
    }
  });
});
