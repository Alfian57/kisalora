import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { compilePromptWithHarness } from "@/modules/ai/prompt-harness";
import type { UniverseRagContext } from "@/modules/ai/rag";
import { sanitizeTtsText, VOICE_PERFORMANCE_PRESETS } from "@/modules/generation/providers/elevenlabs";
import { videoEffectFilters } from "@/modules/render/filters";
import {
  detectLogoMeltingRisk,
  detectNegativeSlowMoBackfire,
  detectVehicleAnimalMotionRisk,
  detectWideLensFaceDistortionRisk,
} from "@/modules/story/video-guardrails";
import { detectExposurePumping } from "@/modules/story/video-quality";
import { applyBeatGridToComposition, generateBarBeatMarkers } from "@/modules/timeline/beat-grid";
import { compositionSchema, createClip, emptyComposition } from "@/modules/timeline/composition";
import { applyRoughCutTransforms } from "@/modules/timeline/rough-cut";
import { createSeamlessLoopFile } from "@/modules/timeline/seamless-loop-core";
import {
  applyPronunciationLexicon,
  is2dStylizedCreativeConfig,
  normalizeCreativeConfig,
} from "@/modules/universe/creative-config";

const execFile = promisify(execFileCallback);

function baseRagContext(overrides?: Partial<UniverseRagContext>): UniverseRagContext {
  return {
    universeName: "Nusantara Chronicles",
    universeGenre: "Live-Action Drama",
    projectLanguage: "en",
    visualStyleDirective: "Naturalistic 35mm cinema",
    characters: [
      {
        id: "c1",
        versionId: "cv1",
        name: "Sari",
        identity: "Harbor archivist",
        appearance: "Worn linen jacket",
        profile: { heightCm: 164 },
        persona: {},
        imageId: null,
        slots: [],
        relationships: [],
      },
    ],
    locations: [
      {
        id: "l1",
        versionId: "lv1",
        name: "Night Pier",
        description: "Rain-slicked harbor pier at midnight",
        details: { time: "night", weather: "light rain", lighting: "dim sodium streetlamps" },
        placeProfile: {},
        imageId: null,
        connections: [],
      },
    ],
    props: [],
    worldLore: [],
    previousBeats: [],
    recommendedReferenceAssetIds: [],
    sources: [],
    ...overrides,
  };
}

function solidFrame(luma: number): Buffer {
  const buf = Buffer.alloc(32 * 32 * 3);
  const clamped = Math.max(0, Math.min(255, Math.round(luma)));
  buf.fill(clamped);
  return buf;
}

describe("Community Loop 1: Anti-Slow-Mo, Alive Eyes, Match Cuts, Brand Logo Melting", () => {
  it("detects self-sabotaging 'not slow motion' phrasing and commercial logo melting risk", () => {
    expect(detectNegativeSlowMoBackfire("Sari sprints down the alley, not slow motion please").risky).toBe(true);
    expect(detectNegativeSlowMoBackfire("Sari sprints down the alley at brisk natural speed").risky).toBe(false);

    expect(detectLogoMeltingRisk("Close-up of actor holding a bottle with readable brand logo").risky).toBe(true);
    expect(detectLogoMeltingRisk("Close-up of actor holding a plain ceramic teacup").risky).toBe(false);
  });

  it("strips backfiring 'not slow motion', injects realtime cadence + alive eyes + match-on-action anchor", () => {
    const out = compilePromptWithHarness({
      feature: "shot",
      kind: "video",
      userPrompt: "Sari runs through the rain, not slow motion, opening the iron gate.",
      context: baseRagContext(),
      motionTempo: "realtime_snappy",
      matchAnchor: { kind: "action_overlap", description: "hand slamming heavy brass latch" },
      organicRealism: true,
    });

    expect(out.compiledPrompt.toLowerCase()).not.toContain("not slow motion");
    expect(out.compiledPrompt.toLowerCase()).toContain("brisk real-time 24fps cadence");
    expect(out.compiledPrompt.toLowerCase()).toContain("natural living acting");
    expect(out.compiledPrompt.toLowerCase()).toContain("match-on-action overlap");
    expect(out.negativePrompt.toLowerCase()).toContain("slow motion");
    expect(out.negativePrompt.toLowerCase()).toContain("dead eyes");
    expect(out.negativePrompt.toLowerCase()).toContain("frozen mannequin extras");
  });

  it("conforms floaty V1 clips to 1.25x real-time and ripples gaps cleanly in rough-cut", () => {
    const comp = emptyComposition();
    const asset1 = "11111111-1111-4111-8111-111111111111";
    const asset2 = "22222222-2222-4222-8222-222222222222";
    comp.clips = [
      createClip("V1", 0, 5000, asset1),
      createClip("V1", 5000, 4000, asset2),
    ];

    const { composition, summary } = applyRoughCutTransforms(comp, {
      trimContactShotLead: false,
      trimDeadSpace: false,
      tightenV1Gaps: true,
      duckBgmUnderDialogue: false,
      deSlowMoClips: true,
      assetDurationById: new Map([
        [asset1, 6000],
        [asset2, 5000],
      ]),
    });

    expect(summary.deSlowMoAdjustedClips).toBe(2);
    expect(composition.clips[0]!.speed).toBe(1.25);
    expect(composition.clips[0]!.durationMs).toBe(4000);
    expect(composition.clips[1]!.startMs).toBe(4000);
    expect(composition.clips[1]!.durationMs).toBe(3200);
    expect(compositionSchema.safeParse(composition).success).toBe(true);
  });
});

describe("Community Loop 2: 2D Cel-Lock, TTS Pronunciation Lexicon, Night Exposure Pumping, Wheels/Animals", () => {
  it("detects 2D stylized universes and suppresses live-action photoreal skin tokens in favor of cel-lock", () => {
    const animeCfg = normalizeCreativeConfig({ themePreset: "anime" });
    expect(is2dStylizedCreativeConfig(animeCfg)).toBe(true);
    expect(is2dStylizedCreativeConfig(normalizeCreativeConfig({ themePreset: "modernDrama" }), "Live-Action")).toBe(false);

    const out = compilePromptWithHarness({
      feature: "shot",
      kind: "video",
      userPrompt: "Sari looks across the harbor under glowing lanterns.",
      context: baseRagContext({
        universeName: "Cel Harbor",
        universeGenre: "2D Anime Fantasy",
        visualStyleDirective: "Hand-drawn cel-shaded anime",
      }),
      stylized2dLock: true,
      organicRealism: true,
    });

    expect(out.compiledPrompt.toLowerCase()).toContain("strict 2d hand-drawn cel-shaded");
    expect(out.compiledPrompt.toLowerCase()).not.toContain("visible skin pores");
    expect(out.negativePrompt.toLowerCase()).toContain("3d cgi render");
  });

  it("applies longest-first whole-word TTS pronunciation lexicon without mutating partial tokens or punctuation", () => {
    const lexicon = [
      { term: "Raka", phonetic: "Rah-kah" },
      { term: "Raka Pratama", phonetic: "Rah-kah Prah-tah-mah" },
      { term: "Majapahit", phonetic: "Mah-jah-pah-hit" },
    ];
    const original = "Raka Pratama visited Majapahit, while Raka's friend Rakan watched.";
    const spoken = applyPronunciationLexicon(original, lexicon);
    expect(spoken).toBe("Rah-kah Prah-tah-mah visited Mah-jah-pah-hit, while Rah-kah's friend Rakan watched.");

    expect(VOICE_PERFORMANCE_PRESETS.tense_urgent.stability).toBeLessThan(VOICE_PERFORMANCE_PRESETS.warm_narrator.stability);
    expect(sanitizeTtsText("Hello [pause] world (whispers)", "eleven_multilingual_v2")).toBe("Hello world");
    expect(sanitizeTtsText("Hello [sighs] world", "eleven_v3")).toBe("Hello [sighs] world");
  });

  it("locks night/low-light exposure in prompt harness and detects exposure pumping oscillation", () => {
    const out = compilePromptWithHarness({
      feature: "shot",
      kind: "video",
      userPrompt: "Sari walks down the dark midnight pier.",
      context: baseRagContext(),
    });
    expect(out.compiledPrompt.toLowerCase()).toContain("low-light exposure lock");

    const stableFrames = [40, 41, 42, 42, 43, 43, 44].map(solidFrame);
    const pumpingFrames = [35, 78, 32, 84, 30, 82, 34].map(solidFrame);
    expect(detectExposurePumping(stableFrames)).toBe(false);
    expect(detectExposurePumping(pumpingFrames)).toBe(true);
  });

  it("flags galloping horses and spinning vehicle wheels", () => {
    expect(detectVehicleAnimalMotionRisk("Wide tracking shot of a galloping horse across the ridge").risky).toBe(true);
    expect(detectVehicleAnimalMotionRisk("The sports car drifting around the rain-soaked corner").risky).toBe(true);
    expect(detectVehicleAnimalMotionRisk("Sari opens an umbrella on the porch").risky).toBe(false);
  });
});

describe("Community Loop 3: Anti-Zoom-Creep, Wide-Lens Face Guard, Deband, Bar Beat-Grid, Seamless Loop FFmpeg", () => {
  it("strips backfiring 'no zoom' phrasing and injects locked-tripod prime lens anti-zoom-creep", () => {
    const out = compilePromptWithHarness({
      feature: "shot",
      kind: "video",
      userPrompt: "Sari listens carefully, no zoom please.",
      cameraMovement: "static",
      context: baseRagContext(),
    });
    expect(out.compiledPrompt.toLowerCase()).not.toContain("no zoom");
    expect(out.compiledPrompt.toLowerCase()).toContain("locked cinema tripod mount");
    expect(out.compiledPrompt.toLowerCase()).toContain("zero push-in zoom creep");
    expect(out.negativePrompt.toLowerCase()).toContain("accidental slow zoom");
  });

  it("flags ultra-wide / fisheye lenses paired with close-up portraits", () => {
    expect(detectWideLensFaceDistortionRisk("16mm", "close_up", "Intimate portrait of Sari").risky).toBe(true);
    expect(detectWideLensFaceDistortionRisk("85mm", "close_up", "Intimate portrait of Sari").risky).toBe(false);
    expect(detectWideLensFaceDistortionRisk("16mm", "wide_shot", "Establishing shot of the pier").risky).toBe(false);
  });

  it("compiles valid FFmpeg deband + micro-dither and silence-safe loudnorm filter graphs that execute cleanly", async () => {
    const chain = videoEffectFilters(
      [{ id: "fx1", kind: "deband", intensity: 0.6, enabled: true }],
      { width: 320, height: 180 },
    );
    expect(chain.some((f) => f.startsWith("deband=") && f.includes("1thr=") && f.includes("blur=1"))).toBe(true);
    expect(chain.some((f) => f.startsWith("noise="))).toBe(true);

    // Execute both deband and loudnorm-on-pure-silence through real FFmpeg so invalid AVOptions or NaN crashes are caught immediately
    const dir = await mkdtemp(join(tmpdir(), "kisalora-deband-loudnorm-"));
    const outPath = join(dir, "out.mp4");
    try {
      await execFile("ffmpeg", [
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=0x101824:s=320x180:r=24:d=0.6",
        "-filter_complex",
        [
          `[0:v]format=rgba,${chain.join(",")},format=yuv420p[v]`,
          "anullsrc=r=48000:cl=stereo,atrim=duration=0.6[s1]",
          "anullsrc=r=48000:cl=stereo,atrim=duration=0.6[s2]",
          "anoisesrc=d=0.6:c=pink:r=48000:a=0.00001,aformat=channel_layouts=stereo[dither]",
          "[s1][s2][dither]amix=inputs=3:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,alimiter=limit=0.95[a]",
        ].join(";"),
        "-map",
        "[v]",
        "-map",
        "[a]",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        outPath,
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 20_000);

  it("generates structural musical bar beat-grid markers and snaps V1 cuts safely within asset bounds", () => {
    // 120 BPM, 4 beats/bar => 1 bar = 2000ms
    const markers = generateBarBeatMarkers(10_000, 120, 4, 0);
    expect(markers.map((m) => m.timeMs)).toEqual([0, 2000, 4000, 6000, 8000]);
    expect(markers[0]!.label).toBe("Bar 1 (120 BPM)");

    const comp = emptyComposition();
    const a1 = "33333333-3333-4333-8333-333333333333";
    const a2 = "44444444-4444-4444-8444-444444444444";
    comp.clips = [
      createClip("V1", 0, 2300, a1),
      createClip("V1", 2300, 3850, a2),
    ];

    const res = applyBeatGridToComposition(
      comp,
      { bpm: 120, beatsPerBar: 4, offsetMs: 0, snapV1Cuts: true },
      new Map([[a1, 4000], [a2, 5000]]),
    );

    expect(res.v1CutsSnapped).toBe(2);
    expect(res.composition.clips[0]!.durationMs).toBe(2000);
    expect(res.composition.clips[1]!.startMs).toBe(2000);
    expect(res.composition.clips[1]!.durationMs).toBe(4000);
    expect(res.markersAdded).toBe(3); // 0, 2000, 4000 for 6000ms total
    expect(compositionSchema.safeParse(res.composition).success).toBe(true);
  });

  it("renders real 0-credit Seamless Crossfade Loop and Boomerang MP4 via FFmpeg", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kisalora-loop-test-"));
    const srcPath = join(dir, "source.mp4");
    const crossfadeOut = join(dir, "crossfade.mp4");
    const boomerangOut = join(dir, "boomerang.mp4");
    try {
      // Synthesize a 2.4s 320x180 test clip with sine audio locally via FFmpeg
      await execFile("ffmpeg", [
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc=duration=2.4:size=320x180:rate=30",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=2.4",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        srcPath,
      ]);

      const crossfade = await createSeamlessLoopFile(srcPath, crossfadeOut, "crossfade", 0.5);
      expect(crossfade.width).toBe(320);
      expect(crossfade.height).toBe(180);
      expect(crossfade.hasAudio).toBe(true);
      // 2.4s - ~0.48s fade ≈ 1.9s
      expect(crossfade.durationMs).toBeGreaterThanOrEqual(1500);
      expect(crossfade.durationMs).toBeLessThanOrEqual(2200);

      const boomerang = await createSeamlessLoopFile(srcPath, boomerangOut, "boomerang");
      expect(boomerang.width).toBe(320);
      expect(boomerang.height).toBe(180);
      expect(boomerang.hasAudio).toBe(true);
      // Forward + Reverse ≈ 4.8s
      expect(boomerang.durationMs).toBeGreaterThanOrEqual(4400);
      expect(boomerang.durationMs).toBeLessThanOrEqual(5200);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
