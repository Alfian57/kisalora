import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { generationCreditCost, quoteInput } from "@/modules/generation/contracts";
import {
  getModelRegistryEntry,
  MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT,
} from "@/modules/generation/model-registry";
import { calculateMarketplaceSplit } from "@/modules/marketplace/service";
import { formatRegionalPrice, supportedDisplayCurrencies } from "@/modules/plans/pricing-display";
import { compareImageStats, extractImageVisualStats } from "@/modules/story/visual-consistency";
import {
  curatedVoiceCatalog,
  findCuratedVoice,
  synthesizeVoiceSampleWav,
} from "@/modules/voice/catalog";

describe("Voice Catalog, Veo 3.1 Fast, LatentSync Lip Sync, Visual Consistency & Phase 4 helpers", () => {
  it("produces valid zero-credit PCM WAV audio previews for curated voices", () => {
    expect(curatedVoiceCatalog.length).toBeGreaterThanOrEqual(10);
    expect(findCuratedVoice("rachel")?.providerVoiceId).toBe("Rachel");
    expect(findCuratedVoice("Adam")?.code).toBe("adam");

    const rachelWav = synthesizeVoiceSampleWav("rachel");
    const arnoldWav = synthesizeVoiceSampleWav("arnold");
    expect(rachelWav.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(rachelWav.subarray(8, 12).toString("ascii")).toBe("WAVE");
    expect(rachelWav.byteLength).toBeGreaterThan(20_000);
    expect(rachelWav.equals(arnoldWav)).toBe(false);
  });

  it("verifies live-verified Vertex Veo 3.1 Fast and ElevenLabs Lip Sync v1 models stay within API cost ceiling", () => {
    const veo = getModelRegistryEntry("video-veo-fast-8s");
    expect(veo).toBeDefined();
    expect(veo!.provider).toBe("vertex");
    expect(veo!.endpoint).toBe("vertex/video/veo-3.1-fast-generate-001");
    expect(veo!.estimatedCostMicroUsd / veo!.credits).toBeLessThanOrEqual(MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT);
    expect(generationCreditCost("video-veo-fast-8s", "", veo!.credits, { durationSeconds: 4 })).toBe(80);
    expect(generationCreditCost("video-veo-fast-8s", "", veo!.credits, { durationSeconds: 6 })).toBe(120);
    expect(generationCreditCost("video-veo-fast-8s", "", veo!.credits, { durationSeconds: 8 })).toBe(160);
    expect(
      generationCreditCost("video-veo-fast-8s", "", veo!.credits, { durationSeconds: 8, generateAudio: true }),
    ).toBe(200);

    const lipSync = getModelRegistryEntry("video-lipsync");
    expect(lipSync).toBeDefined();
    expect(lipSync!.provider).toBe("elevenlabs");
    expect(lipSync!.endpoint).toBe("elevenlabs/lipsync/eleven_lipsync_v1");
    expect(lipSync!.credits).toBe(70);
    expect(generationCreditCost("video-lipsync", "", lipSync!.credits, { durationSeconds: 3 })).toBe(70);
    expect(generationCreditCost("video-lipsync", "", lipSync!.credits, { durationSeconds: 10 })).toBe(140);
    expect(lipSync!.estimatedCostMicroUsd / lipSync!.credits).toBeLessThanOrEqual(
      MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT,
    );

    const validLipSync = quoteInput.safeParse({
      universeId: "11111111-1111-4111-8111-111111111111",
      modelCode: "video-lipsync",
      kind: "video",
      parameters: {
        videoReferenceId: "22222222-2222-4222-8222-222222222222",
        audioReferenceId: "33333333-3333-4333-8333-333333333333",
      },
      referenceVersionIds: [],
    });
    expect(validLipSync.success).toBe(true);

    const missingAudioLipSync = quoteInput.safeParse({
      universeId: "11111111-1111-4111-8111-111111111111",
      modelCode: "video-lipsync",
      kind: "video",
      parameters: {
        videoReferenceId: "22222222-2222-4222-8222-222222222222",
      },
      referenceVersionIds: [],
    });
    expect(missingAudioLipSync.success).toBe(false);
  });

  it("scores matching visuals near 100 and diverging visuals significantly lower", async () => {
    const emerald = await sharp({
      create: { width: 128, height: 72, channels: 3, background: { r: 20, g: 75, b: 48 } },
    })
      .png()
      .toBuffer();
    const brightIvory = await sharp({
      create: { width: 128, height: 72, channels: 3, background: { r: 245, g: 240, b: 225 } },
    })
      .png()
      .toBuffer();

    const emeraldStats = await extractImageVisualStats(emerald);
    const ivoryStats = await extractImageVisualStats(brightIvory);

    const same = compareImageStats(emeraldStats, emeraldStats);
    expect(same.paletteScore).toBe(100);
    expect(same.lightingScore).toBe(100);
    expect(same.aspectAligned).toBe(true);

    const diff = compareImageStats(emeraldStats, ivoryStats);
    expect(diff.paletteScore).toBeLessThan(30);
    expect(diff.lightingScore).toBeLessThan(40);
  });

  it("formats regional display currencies and computes exact 80/20 marketplace splits", () => {
    for (const currency of supportedDisplayCurrencies) {
      const formatted = formatRegionalPrice(2900, currency, "en");
      expect(formatted.amount).toBeGreaterThan(0);
      expect(formatted.formatted.length).toBeGreaterThan(2);
    }

    expect(calculateMarketplaceSplit(0)).toEqual({
      priceCredits: 0,
      sellerPayoutCredits: 0,
      platformFeeCredits: 0,
    });
    const split100 = calculateMarketplaceSplit(100);
    expect(split100).toEqual({
      priceCredits: 100,
      sellerPayoutCredits: 80,
      platformFeeCredits: 20,
    });
    const split77 = calculateMarketplaceSplit(77);
    expect(split77.sellerPayoutCredits + split77.platformFeeCredits).toBe(77);
  });
});
