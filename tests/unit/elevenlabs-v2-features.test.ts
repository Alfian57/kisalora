import { createHmac } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decryptSecret, encryptSecret, maskSecretKey } from "@/lib/crypto/secrets";
import {
  buildBonusCreditResetEmail,
  buildPasswordResetEmail,
  buildVerifyOtpEmail,
  escapeHtml,
} from "@/lib/mail/templates";
import { extractClientIp, resolveClientIp } from "@/lib/net/client-ip";
import { isPrivateOrReservedIp } from "@/lib/net/ssrf";
import {
  APP_TIMEZONE,
  APP_UTC_OFFSET_LABEL,
  formatAppDateKey,
  formatAppDateTime,
  parseJakartaDateTime,
  toJakartaDateTimeLocalValue,
} from "@/lib/time/jakarta";
import { computeNextRunAt } from "@/modules/credit/reset-scheduler";
import { readZipArchive } from "@/modules/export/zip-reader";
import { verifyElevenLabsWebhookSignature } from "@/modules/generation/elevenlabs-webhook";
import { getModelBrand } from "@/modules/generation/model-brand";
import {
  MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT,
  modelRegistry,
} from "@/modules/generation/model-registry";
import { elevenLabsEndpoint } from "@/modules/generation/providers/elevenlabs";
import { isElevenLabsFailoverStatus } from "@/modules/generation/providers/key-pool";
import { dimensions } from "@/modules/render/manifest";
import {
  buildCameraPromptSnippet,
  cameraAnglePresets,
  resolveAutoCameraDirection,
} from "@/modules/story/camera-angles";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { duplicateMany, pasteClips } from "@/modules/timeline/editing";
import { assembleTrailerComposition, designTrailerBeats } from "@/modules/trailer/director";

function buildRawZipWithForgedSizes(
  entryName: string,
  rawPayload: Buffer,
  overrideCompressedSize?: number,
  overrideUncompressedSize?: number,
): Buffer {
  const nameBuf = Buffer.from(entryName, "utf8");
  const compressed = deflateRawSync(rawPayload);
  const compSize = overrideCompressedSize ?? compressed.length;
  const uncompSize = overrideUncompressedSize ?? rawPayload.length;

  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0, 6);
  localHeader.writeUInt16LE(8, 8); // deflate
  localHeader.writeUInt32LE(0, 14); // crc32
  localHeader.writeUInt32LE(compSize, 18);
  localHeader.writeUInt32LE(uncompSize, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);
  nameBuf.copy(localHeader, 30);

  const centralDirOffset = localHeader.length + compressed.length;
  const centralHeader = Buffer.alloc(46 + nameBuf.length);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(0, 8);
  centralHeader.writeUInt16LE(8, 10);
  centralHeader.writeUInt32LE(0, 16);
  centralHeader.writeUInt32LE(compSize, 20);
  centralHeader.writeUInt32LE(uncompSize, 24);
  centralHeader.writeUInt16LE(nameBuf.length, 28);
  centralHeader.writeUInt16LE(0, 30);
  centralHeader.writeUInt16LE(0, 32);
  centralHeader.writeUInt32LE(0, 42);
  nameBuf.copy(centralHeader, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralHeader.length, 12);
  eocd.writeUInt32LE(centralDirOffset, 16);

  return Buffer.concat([localHeader, compressed, centralHeader, eocd]);
}

describe("ElevenLabs v2 migration, crypto, webhook & brand alignment", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("encrypts and decrypts ElevenLabs API keys with AES-256-GCM and rejects tampering", () => {
    vi.stubEnv("SECRETS_ENCRYPTION_KEY", "test-encryption-secret-key-32chars!");
    const rawKey = "sk_elevenlabs_live_9876543210abcdef";
    const encrypted = encryptSecret(rawKey, "elevenlabs-api-key-v1");

    expect(encrypted).not.toContain(rawKey);
    expect(encrypted.startsWith("v2:")).toBe(true);
    expect(decryptSecret(encrypted, "elevenlabs-api-key-v1")).toBe(rawKey);
    expect(decryptSecret(encrypted, "different-purpose")).toBeNull();
    expect(decryptSecret(`${encrypted.slice(0, -2)}AA`, "elevenlabs-api-key-v1")).toBeNull();
    expect(maskSecretKey(rawKey)).toBe("sk_ele...cdef");
  });

  it("contains zero fal.ai or OpenRouter models, maps all 40 models to 4 active providers within cost ceiling, and resolves model brands", () => {
    expect(modelRegistry).toHaveLength(40);
    const activeProviders = new Set(["elevenlabs", "vertex", "alibaba", "nexabot"]);
    for (const model of modelRegistry) {
      expect(activeProviders.has(model.provider)).toBe(true);
      expect(model.endpoint).not.toContain("fal-ai/");
      expect(model.endpoint).not.toContain("openrouter");
      if (model.provider === "elevenlabs") {
        expect(elevenLabsEndpoint(model.code)).toBe(model.endpoint);
      }
      expect(model.estimatedCostMicroUsd / model.credits).toBeLessThanOrEqual(
        MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT,
      );
    }

    // Advanced ElevenLabs audio models all registered
    const expectedAudioCodes = [
      "voice-flash",
      "voice-en",
      "voice-id",
      "voice-v3",
      "audio-dialogue",
      "audio-sfx",
      "audio-music",
      "audio-video-to-music",
      "audio-stem-separation",
      "audio-scribe",
      "audio-isolation",
      "audio-voice-changer",
      "audio-voice-design",
      "audio-dubbing",
    ];
    for (const code of expectedAudioCodes) {
      expect(modelRegistry.some((m) => m.code === code && m.provider === "elevenlabs")).toBe(true);
    }

    // Failover status classification
    expect(isElevenLabsFailoverStatus(401)).toBe(true);
    expect(isElevenLabsFailoverStatus(402)).toBe(true);
    expect(isElevenLabsFailoverStatus(429)).toBe(true);
    expect(isElevenLabsFailoverStatus(503)).toBe(true);
    expect(isElevenLabsFailoverStatus(400, '{"detail":{"status":"quota_exceeded"}}')).toBe(true);
    expect(isElevenLabsFailoverStatus(400, '{"detail":{"status":"invalid_prompt"}}')).toBe(false);

    // Brand resolution aligned to 3 active providers (Vertex AI / Google, Alibaba / Qwen & Wan, ElevenLabs)
    expect(getModelBrand("image-draft", "z-image-turbo").id).toBe("alibaba");
    expect(getModelBrand("image-reference", "gemini-nano-banana-2.1").id).toBe("google");
    expect(getModelBrand("video-preview-4s", "veo-3.1-lite-generate-001").id).toBe("google");
    expect(getModelBrand("video-wan-standard", "wan2.7-i2v").id).toBe("alibaba");
    expect(getModelBrand("audio-music", "elevenlabs/music/music_v2_5").id).toBe("elevenlabs");
    expect(getModelBrand("video-nexabot-muse2", "nexabot/nexavids").id).toBe("nexabot");
  });

  it("verifies ElevenLabs HMAC-SHA256 webhook signatures strictly within replay window", () => {
    const secret = "el_webhook_secret_unit_test";
    const body = JSON.stringify({ id: "req_abc", status: "completed" });
    const now = 1_800_000_000;
    const sig = createHmac("sha256", secret).update(`${now}.${body}`, "utf8").digest("hex");

    expect(verifyElevenLabsWebhookSignature(body, `t=${now},v0=${sig}`, secret, now)).toBe(true);
    expect(verifyElevenLabsWebhookSignature(body, `t=${now},v0=${sig}`, secret, now + 1801)).toBe(false);
    expect(verifyElevenLabsWebhookSignature(`${body} `, `t=${now},v0=${sig}`, secret, now)).toBe(false);
    expect(verifyElevenLabsWebhookSignature(body, "invalid-header", secret, now)).toBe(false);
  });
});

describe("Camera Angles, Higgsfield Trailer Director & Unlimited Video Export", () => {
  it("resolves manual and automatic camera angles without repeating consecutive presets", () => {
    expect(cameraAnglePresets.length).toBe(17);

    const manualSnippet = buildCameraPromptSnippet({
      mode: "manual",
      angle: "dutch_angle",
      movement: "whip_pan",
      lens: "35mm_cinematic",
    });
    expect(manualSnippet.toLowerCase()).toContain("dutch");
    expect(manualSnippet.toLowerCase()).toContain("whip pan");

    const opening = resolveAutoCameraDirection({
      shotIndex: 0,
      totalShots: 4,
      action: "A lantern ship arrives at the foggy emerald harbor",
    });
    expect(opening.angle).toBe("establishing");

    const action = resolveAutoCameraDirection({
      shotIndex: 1,
      totalShots: 4,
      action: "Kael sprints and leaps across the rooftops during a chase",
    });
    expect(action.angle).toBe("tracking_side");

    const deduped = resolveAutoCameraDirection({
      shotIndex: 2,
      totalShots: 4,
      previousAngle: "tracking_side",
      action: "She continues to run across the narrow alley",
    });
    expect(deduped.angle).not.toBe("tracking_side");
  });

  it("designs Higgsfield-style rapid-cut trailer beats and assembles a playable timeline with kinetic titles", () => {
    const beats = designTrailerBeats({
      universeName: "Emerald Rift",
      universeDescription: "An arcane cyberpunk sanctuary",
      genre: "sci-fi fantasy",
      preset: "higgsfield_hype",
      targetDurationSec: 15,
      tagline: "BREAK THE SILENCE",
      ctaText: "WATCH NOW",
      language: "en",
    });

    expect(beats.length).toBeGreaterThanOrEqual(8);
    expect(beats[0]!.phase).toBe("hook");
    expect(beats[beats.length - 1]!.phase).toBe("cta");
    for (const beat of beats) {
      expect(beat.durationMs).toBeGreaterThanOrEqual(700);
      expect(beat.durationMs).toBeLessThanOrEqual(2400);
    }

    const comp = assembleTrailerComposition({
      beats,
      aspectRatio: "9:16",
      preset: "higgsfield_hype",
      visualAssets: [{ id: "11111111-1111-4111-8111-111111111111", assetType: "video", durationMs: 5000, originalName: "clip.mp4" }],
      audioAssets: [{ id: "22222222-2222-4222-8222-222222222222", assetType: "audio", durationMs: 20000, originalName: "bgm.mp3" }],
      includeKineticTitles: true,
      shotIds: [],
    });

    expect(comp.aspectRatio).toBe("9:16");
    expect(comp.clips.some((c) => c.trackId === "V1")).toBe(true);
    expect(comp.clips.some((c) => c.trackId === "T1" && c.textStyle?.textAnim === "wordPop")).toBe(true);
    expect(comp.clips.some((c) => c.trackId === "A1")).toBe(true);
  });

  it("computes crisp short-side portrait dimensions and assigns fresh group/keyframe/effect IDs on clip duplication", () => {
    expect(dimensions("9:16", 720)).toEqual({ width: 720, height: 1280 });
    expect(dimensions("9:16", 1080)).toEqual({ width: 1080, height: 1920 });
    expect(dimensions("16:9", 720)).toEqual({ width: 1280, height: 720 });
    expect(dimensions("16:9", 1080)).toEqual({ width: 1920, height: 1080 });

    const base = emptyComposition();
    const clip = createClip("V1", 0, 10_000, "11111111-1111-4111-8111-111111111111", "");
    clip.groupId = "33333333-3333-4333-8333-333333333333";
    clip.keyframes = [{ id: "44444444-4444-4444-8444-444444444444", timeMs: 500, scale: 1.15, easing: "easeOut" }];
    clip.effects = [{ id: "55555555-5555-4555-8555-555555555555", kind: "vignette", intensity: 0.3, enabled: true }];
    base.clips.push(clip);

    const dup = duplicateMany(base, new Set([clip.id]));
    expect(dup.created).toHaveLength(1);
    const cloned = dup.created[0]!;
    expect(cloned.id).not.toBe(clip.id);
    expect(cloned.groupId).toBeTruthy();
    expect(cloned.groupId).not.toBe("33333333-3333-4333-8333-333333333333");
    expect(cloned.keyframes[0]!.id).not.toBe("44444444-4444-4444-8444-444444444444");
    expect(cloned.effects[0]!.id).not.toBe("55555555-5555-4555-8555-555555555555");

    const pasted = pasteClips(dup.data, [clip], 20_000);
    expect(pasted.created[0]!.startMs).toBe(20_000);
    expect(pasted.created[0]!.groupId).not.toBe("33333333-3333-4333-8333-333333333333");
    expect(pasted.created[0]!.keyframes[0]!.id).not.toBe("44444444-4444-4444-8444-444444444444");
  });
});

describe("Asia/Jakarta (UTC+7) Timezone, Branded Emails & Security Hardening", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("formats and parses Asia/Jakarta (UTC+7) timestamps and schedules recurring resets accurately", () => {
    expect(APP_TIMEZONE).toBe("Asia/Jakarta");
    expect(APP_UTC_OFFSET_LABEL).toBe("UTC+7");

    // 2026-12-31 18:30 UTC == 2027-01-01 01:30 Asia/Jakarta (UTC+7)
    const utcDate = new Date("2026-12-31T18:30:00.000Z");
    expect(formatAppDateKey(utcDate)).toBe("2027-01-01");
    expect(toJakartaDateTimeLocalValue(utcDate)).toBe("2027-01-01T01:30");
    expect(formatAppDateTime(utcDate, "en")).toContain("(UTC+7)");
    expect(formatAppDateTime(utcDate, "id")).toContain("(UTC+7)");

    const parsed = parseJakartaDateTime("2027-01-01T01:30");
    expect(parsed?.toISOString()).toBe("2026-12-31T18:30:00.000Z");

    const nextMonthly = computeNextRunAt(
      { scheduleType: "recurring_monthly", dayOfMonth: 1, hourJakarta: 0, minuteJakarta: 0 },
      new Date("2026-12-31T17:00:00.000Z"), // Exactly 2027-01-01 00:00 WIB -> must advance to 2027-02-01 00:00 WIB
    );
    expect(nextMonthly?.toISOString()).toBe("2027-01-31T17:00:00.000Z");
  });

  it("renders Kisalora branded HTML + plain-text emails with XSS escaping, UTC+7, and zero purple", () => {
    const verify = buildVerifyOtpEmail({
      locale: "en",
      code: "482910",
      expiresAt: new Date("2026-12-31T18:00:00.000Z"),
    });
    expect(verify.html).toContain("482910");
    expect(verify.html).toContain("UTC+7");
    expect(verify.html).toContain("#101214");
    expect(verify.html).toContain("#DFBE78");
    expect(verify.html.toLowerCase()).not.toMatch(/(#7c3aed|#8b5cf6|#a855f7|purple)/);
    expect(verify.text).toContain("482910");

    const reset = buildPasswordResetEmail({
      locale: "id",
      resetUrl: "https://kisalora.com/id/reset?t=<script>alert(1)</script>",
    });
    expect(reset.html).not.toContain("<script>");
    expect(reset.html).toContain("&lt;script&gt;");

    const bonus = buildBonusCreditResetEmail({
      locale: "en",
      name: 'Alice "<b>Admin</b>"',
      planName: "Creator",
      creditsAdded: 1200,
      expiresAt: new Date("2027-01-31T17:00:00.000Z"),
      studioUrl: "https://kisalora.com/en/studio",
    });
    expect(bonus.html).not.toContain("<b>Admin</b>");
    expect(bonus.html).toContain(escapeHtml('Alice "<b>Admin</b>"'));
    expect(bonus.html).toContain("+1200");
    expect(bonus.text).toContain("https://kisalora.com/en/studio");
  });

  it("extracts trusted proxy IP safely, blocks IPv6 SSRF bypasses, and defeats forged-header ZIP bombs", () => {
    vi.stubEnv("TRUST_PROXY_HEADERS", "true");
    const spoofedHeaders = new Headers({
      "x-forwarded-for": "1.2.3.4, 5.6.7.8",
      "cf-connecting-ip": "203.0.113.42",
      "x-real-ip": "198.51.100.10",
    });
    expect(extractClientIp(spoofedHeaders)).toBe("203.0.113.42");
    expect(resolveClientIp(spoofedHeaders)).toBe("203.0.113.42");

    // Without cf-connecting-ip or x-real-ip, spoofed X-Forwarded-For MUST be ignored!
    const onlyXff = new Headers({ "x-forwarded-for": "1.2.3.4" });
    expect(extractClientIp(onlyXff)).toBe("127.0.0.1");

    // IPv6 hex-mapped & NAT64 SSRF checks
    expect(isPrivateOrReservedIp("::ffff:7f00:0001")).toBe(true);
    expect(isPrivateOrReservedIp("64:ff9b::169.254.169.254")).toBe(true);
    expect(isPrivateOrReservedIp("2606:4700:4700::1111")).toBe(false);

    // Forged compressedSize = 0 ZIP bomb must be rejected!
    const forgedZeroZip = buildRawZipWithForgedSizes("manifest.json", Buffer.from("hello world"), 0, 11);
    expect(() => readZipArchive(forgedZeroZip)).toThrow(/compressed size/i);

    // Extreme compression ratio bomb (200 KB of zeros compresses to ~210 bytes -> ratio > 900x)
    const bombZip = buildRawZipWithForgedSizes("bomb.txt", Buffer.alloc(200_000, 0x41));
    expect(() => readZipArchive(bombZip, { maxCompressionRatio: 50 })).toThrow(/ratio/i);
  });
});
