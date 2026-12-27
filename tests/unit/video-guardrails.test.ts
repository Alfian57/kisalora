import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
import { renderMockLipSyncVideo, renderMockVideo, renderMockVoice } from "@/modules/generation/mock-media";
import { describe, expect, it } from "vitest";
import type { scenes, shots } from "@/db/schema";
import { compilePromptWithHarness } from "@/modules/ai/prompt-harness";
import { castReferencesForShot } from "@/modules/ai/reference-caster";
import { estimateSpeechMs, motionRisks, propChanges, relayCompatible, screenDirectionReversed } from "@/modules/story/video-guardrails";
import { inspectVideoSamples, sampleVideoQuality } from "@/modules/story/video-quality";
import { assembleStoryboard, type EditorScene, type Media } from "@/modules/timeline/assembly";
import { durationMs } from "@/modules/timeline/composition";

const shot = (fields: Partial<typeof shots.$inferSelect> = {}) => ({
  id: "shot", sceneId: "scene", camera: "medium", characterVersionId: "hero-v1",
  production: { status: "approved", pictureId: "keyframe", screenDirection: "left-to-right" },
  continuityMeta: {}, ...fields,
}) as typeof shots.$inferSelect;
const scene = (fields: Partial<typeof scenes.$inferSelect> = {}) => ({
  id: "scene", locationVersionId: "forest", before: {}, after: {}, continuitySnapshot: {}, ...fields,
}) as typeof scenes.$inferSelect;

describe("image-to-video continuity safeguards", () => {
  it("relays only a compatible approved composition", () => {
    const a = shot();
    const b = shot({ id: "next" });
    expect(relayCompatible(a, b, scene(), scene())).toBe(true);
    expect(relayCompatible(a, b, scene(), scene({ id: "next", locationVersionId: "room" }))).toBe(false);
    expect(relayCompatible(a, shot({ characterVersionId: "other" }), scene(), scene())).toBe(false);
    expect(relayCompatible(a, shot({ camera: "macro close-up" }), scene(), scene())).toBe(false);
    expect(relayCompatible(a, b, scene(), scene({ id: "next", continuitySnapshot: { cutGrammar: "dissolve" } }))).toBe(false);
    expect(screenDirectionReversed("left-to-right", "right-to-left")).toBe(true);
    expect(propChanges(shot({ production: { props: [{ versionId: "book", ownerId: "hero" }] } }), b)).toEqual(["book"]);
  });

  it("uses a single scene frame in relay mode, even with extra reference slots", () => {
    expect(castReferencesForShot({
      directionText: "portrait", maxReferences: 6, previousTailFrameId: "scene-frame", relayOnly: true,
      characters: [{ id: "hero", versionId: "v1", name: "Hero", identity: "", appearance: "", profile: {}, persona: {},
        imageId: "portrait", slots: [], relationships: [] }],
      locations: [], props: [],
    }).assetIds).toEqual(["scene-frame"]);
  });

  it("keeps motion and anti-cloning guardrails within the provider prompt budget", () => {
    const result = compilePromptWithHarness({
      kind: "video", feature: "shot", maxLength: 1000, supportsNegativePrompt: false, hasSceneFrame: true,
      userPrompt: "Walk past the window. ".repeat(200), videoDirection: "Single continuous shot over 5 seconds.",
      context: { universeName: "Studio", universeGenre: "", projectLanguage: "en", characters: [], locations: [],
        props: [], worldLore: [], previousBeats: [], recommendedReferenceAssetIds: [], sources: [] },
    });
    expect(result.compiledPrompt.length).toBeLessThanOrEqual(1000);
    expect(result.compiledPrompt).toContain("single person");
    expect(result.compiledPrompt).toContain("Single continuous shot over 5 seconds.");
    expect(result.negativePrompt).toContain("end-frame snap");
    expect(result.compiledPrompt).toContain("Walk past");
  });

  it("flags prolonged tiny actions, extreme camera changes and long speech", () => {
    expect(motionRisks("A character nods and smiles", 10).freeze).toBe(true);
    expect(motionRisks("Wide shot becomes macro close-up", 5).extreme).toBe(true);
    expect(estimateSpeechMs("Satu dua tiga empat lima enam tujuh delapan sembilan sepuluh", "id")).toBeGreaterThan(4000);
  });

  it("marks missing footage, skips overflowing speech, and avoids duplicating embedded audio", () => {
    const media = new Map<string, Media>([
      ["video", { id: "video", type: "video", name: "Video", durationMs: 2000, mock: false, embeddedAudioIds: ["synced"] }],
      ["synced", { id: "synced", type: "audio", name: "Synced", durationMs: 1000, mock: false }],
      ["long", { id: "long", type: "audio", name: "Long", durationMs: 3000, mock: false }],
    ]);
    const scenes: EditorScene[] = [{ id: "scene", title: "Scene", shots: [{
      id: "shot", title: "Shot", durationMs: 5000, videoId: "video", approved: true,
      dialogue: [{ text: "Hi", speaker: "Hero", audioId: "synced", startMs: 0, endMs: 1000 },
        { text: "Too long", speaker: "Hero", audioId: "long", startMs: 3500, endMs: 4500 }],
    }] }];
    const assembly = assembleStoryboard(scenes, media);
    expect(assembly.skippedAudio).toBe(2);
    expect(assembly.lipSyncMismatches).toBe(1);
    expect(assembly.result.clips[0].muted).toBe(true);
    expect(assembly.missingMs).toBe(2500);
    expect(durationMs(assembly.result)).toBe(5000);
    expect(assembly.result.clips.filter((clip) => clip.trackId.startsWith("A"))).toHaveLength(0);
    expect(assembly.result.clips.find((clip) => clip.freezeAtSourceMs !== null)?.durationMs).toBe(500);
    expect(assembly.result.clips[0].keyframes).toHaveLength(4);
    expect(assembly.result.clips[0].fadeInMs).toBe(0);
    scenes[0].shots[0].dialogue = [scenes[0].shots[0].dialogue[0]];
    const matching = assembleStoryboard(scenes, media);
    expect(matching.lipSyncMismatches).toBe(0);
    expect(matching.skippedAudio).toBe(0);
    expect(matching.result.clips[0].muted).toBe(false);
    expect(matching.result.clips.filter((clip) => clip.trackId.startsWith("A"))).toHaveLength(0);
  });

  it("samples a locally encoded clip and pads shorter mock lip-sync audio without shortening the video", async ({ skip }) => {
    const execFile = promisify(execFileCallback);
    try { await execFile("ffmpeg", ["-version"]); await execFile("ffprobe", ["-version"]); }
    catch { skip(); return; }
    const folder = await mkdtemp(join(tmpdir(), "kisalora-video-test-"));
    try {
      const image = join(folder, "frame.png");
      const video = join(folder, "video.mp4");
      const audio = join(folder, "voice.mp3");
      const output = join(folder, "synced.mp4");
      await sharp({ create: { width: 64, height: 64, channels: 3, background: "#386343" } }).png().toFile(image);
      await renderMockVideo(image, 2, video, false);
      const sampled = await sampleVideoQuality(video, 2000);
      expect(sampled.lastFrame.byteLength).toBeGreaterThan(0);
      await renderMockVoice(1, audio);
      await renderMockLipSyncVideo(video, audio, output);
      const { stdout } = await execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "json", output]);
      const result = JSON.parse(stdout) as { format: { duration: string } };
      expect(Number(result.format.duration)).toBeGreaterThanOrEqual(1.9);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }, 30000);

  it("reports sampled freeze, snap and lighting differences as advisory signals", () => {
    const frame = (value: number) => Buffer.alloc(32 * 32 * 3, value);
    expect(inspectVideoSamples([frame(20), frame(25), frame(30), frame(30), frame(30)])).toContain("frozenEnding");
    expect(inspectVideoSamples([frame(10), frame(12), frame(14), frame(15), frame(17), frame(200)])).toEqual(["endFrameSnap", "lightingShift"]);
  });
});
