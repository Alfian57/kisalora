import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ screen: vi.fn() }));
vi.mock("@/modules/billing/dodo-provider", () => ({ dodoClient: () => ({ moderation: { screen: mocks.screen } }) }));
import { moderateContent, moderationMode } from "@/modules/generation/moderation";
import { modelPermittedByContentPolicy, isCuratedVoiceId } from "@/modules/generation/content-policy";

function mockScreenEnvironment() {
  vi.stubEnv("KISALORA_ENV", "test");
  vi.stubEnv("DODO_MODERATION_MODE", "test");
}

function liveEnvironment() {
  vi.stubEnv("KISALORA_ENV", "production");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("PAYMENT_PROVIDER_MODE", "live");
  vi.stubEnv("AI_PROVIDER_MODE", "live");
  vi.stubEnv("DODO_MODERATION_MODE", "live");
}

afterEach(() => {
  vi.unstubAllEnvs();
  mocks.screen.mockReset();
});

describe("Dodo content moderation", () => {
  it("accepts an allowed test verdict without using live moderation", async () => {
    mockScreenEnvironment();
    mocks.screen.mockResolvedValue({ decision: "allow", mock: true });
    await expect(moderateContent({ live: false, stage: "input", texts: ["A forest archive"] })).resolves.toBeUndefined();
    expect(mocks.screen).toHaveBeenCalledOnce();
  });

  it("accepts live OpenAPI verdicts when mock field is omitted or false", async () => {
    liveEnvironment();
    mocks.screen.mockResolvedValueOnce({ decision: "allow" });
    await expect(moderateContent({ live: true, stage: "input", texts: ["A forest archive"] })).resolves.toBeUndefined();
    mocks.screen.mockResolvedValueOnce({ decision: "allow", mock: false });
    await expect(moderateContent({ live: true, stage: "output", texts: ["Generated scene description"] })).resolves.toBeUndefined();
    expect(mocks.screen).toHaveBeenCalledTimes(2);
  });

  it.each(["flag", "deny"])("blocks %s results", async (decision) => {
    mockScreenEnvironment();
    mocks.screen.mockResolvedValue({ decision, mock: true });
    await expect(moderateContent({ live: false, stage: "input", texts: ["A forest archive"] })).rejects.toMatchObject({ code: "CONTENT_POLICY_VIOLATION" });
  });

  it("blocks real generation without live moderation and never accepts a mock live verdict", async () => {
    mockScreenEnvironment();
    await expect(moderateContent({ live: true, stage: "input", texts: ["A forest archive"] })).rejects.toMatchObject({ code: "MODERATION_UNAVAILABLE" });
    expect(mocks.screen).not.toHaveBeenCalled();
    liveEnvironment();
    mocks.screen.mockResolvedValue({ decision: "allow", mock: true });
    await expect(moderateContent({ live: true, stage: "input", texts: ["A forest archive"] })).rejects.toMatchObject({ code: "MODERATION_UNAVAILABLE" });
  });

  it("returns MODERATION_UNAVAILABLE when DODO_MODERATION_MODE is invalid", () => {
    vi.stubEnv("DODO_MODERATION_MODE", "INVALID_MODE");
    expect(() => moderationMode(false)).toThrowError();
    try {
      moderationMode(true, "input");
    } catch (error) {
      expect(error).toMatchObject({ status: 503, code: "MODERATION_UNAVAILABLE" });
    }
  });

  it("skips empty/whitespace-only texts and splits long prompts into overlapping chunks", async () => {
    mockScreenEnvironment();
    mocks.screen.mockResolvedValue({ decision: "allow", mock: true });
    await expect(moderateContent({ live: false, stage: "input", texts: ["   ", "\n\t"] })).resolves.toBeUndefined();
    expect(mocks.screen).not.toHaveBeenCalled();

    const longText = "a".repeat(8000);
    await expect(moderateContent({ live: false, stage: "input", texts: [longText] })).resolves.toBeUndefined();
    expect(mocks.screen).toHaveBeenCalledTimes(2);
    const secondCallText = (mocks.screen.mock.calls[1]?.[0] as { text?: string })?.text ?? "";
    expect(secondCallText.length).toBe(700);
  });

  it("pads tiny inline images to at least 32x32 before screening", async () => {
    mockScreenEnvironment();
    mocks.screen.mockResolvedValue({ decision: "allow", mock: true });
    const tinyPng = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 20, g: 80, b: 40 } },
    }).png().toBuffer();

    await expect(moderateContent({
      live: false,
      stage: "input",
      inlineImages: [{ base64Data: tinyPng.toString("base64") }],
    })).resolves.toBeUndefined();
    expect(mocks.screen).toHaveBeenCalledOnce();
    const sentBase64 = (mocks.screen.mock.calls[0]?.[0] as { image?: string })?.image;
    expect(sentBase64).toBeTruthy();
    const meta = await sharp(Buffer.from(sentBase64!, "base64")).metadata();
    expect(meta.width).toBeGreaterThanOrEqual(32);
    expect(meta.height).toBeGreaterThanOrEqual(32);
  });

  it("fails closed when the moderator throws", async () => {
    liveEnvironment();
    mocks.screen.mockRejectedValue(new Error("provider unavailable"));
    await expect(moderateContent({ live: true, stage: "output", texts: ["A forest archive"] })).rejects.toMatchObject({ stage: "output", code: "MODERATION_UNAVAILABLE" });
  });

  it("locks high-risk media operations in production until explicit owner approval", () => {
    liveEnvironment();
    vi.stubEnv("DODO_RESTRICTED_MEDIA_APPROVED", "false");
    for (const model of ["audio-dubbing", "audio-voice-changer", "video-lipsync"]) {
      expect(modelPermittedByContentPolicy(model, true)).toBe(false);
      expect(modelPermittedByContentPolicy(model, false)).toBe(false);
    }
    vi.stubEnv("DODO_RESTRICTED_MEDIA_APPROVED", "true");
    for (const model of ["audio-dubbing", "audio-voice-changer", "video-lipsync"]) {
      expect(modelPermittedByContentPolicy(model, true)).toBe(true);
    }
    expect(modelPermittedByContentPolicy("voice-v3", true)).toBe(true);
    expect(isCuratedVoiceId("Rachel")).toBe(true);
    expect(isCuratedVoiceId("unknownProviderVoiceId12345")).toBe(false);
  });
});
