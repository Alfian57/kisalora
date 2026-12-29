import { afterEach, describe, expect, it, vi } from "vitest";
import { budgetQuoteForProvider, configuredModelCost, llmBudgetQuote } from "@/modules/generation/budget";
import {
  generationCreditCost,
  idempotencyKey,
  isPremiumModel,
  jobInput,
  pageInput,
  quoteInput,
} from "@/modules/generation/contracts";
import { getModelBrand } from "@/modules/generation/model-brand";
import { getLlmProviderMode } from "@/modules/generation/providers/llm";
import {
  generatedDialogueLineSchema,
  sceneBlueprintSchema,
  sceneGenerateCommitInput,
  sceneGeneratePreviewInput,
} from "@/modules/generation/scene-contracts";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("generation/model-brand", () => {
  it("resolves brands across Vertex AI, Alibaba Model Studio, and ElevenLabs", () => {
    expect(getModelBrand("llm-qwen-flash").id).toBe("alibaba");
    expect(getModelBrand("custom", "qwen-4-max").id).toBe("alibaba");
    expect(getModelBrand("image-draft").id).toBe("alibaba");
    expect(getModelBrand("video-wan-standard").id).toBe("alibaba");
    expect(getModelBrand("video-happywan-draft").id).toBe("alibaba");
    expect(getModelBrand("voice-id").id).toBe("elevenlabs");
    expect(getModelBrand("audio-sfx").id).toBe("elevenlabs");
    expect(getModelBrand("image-reference").id).toBe("google");
    expect(getModelBrand("video-veo-pro-8s").id).toBe("google");
    expect(getModelBrand("llm-gemini-pro").id).toBe("google");
    expect(getModelBrand("unknown-code", "unknown/model", "Unknown").id).toBe("google");
  });
});

describe("generation/scene-contracts", () => {
  it("applies preview defaults and enforces prompt, shotCount, character limits, and strict keys", () => {
    const parsed = sceneGeneratePreviewInput.parse({ prompt: "  A lantern lights the dock  " });
    expect(parsed).toMatchObject({
      prompt: "A lantern lights the dock",
      modelCode: "llm-qwen-flash",
      shotCount: 4,
      tone: "cinematic",
      pacing: "balanced",
      language: "id",
      locationVersionId: null,
      characterVersionIds: [],
      includeDialogue: true,
    });

    expect(sceneGeneratePreviewInput.safeParse({ prompt: "   hi   " }).success).toBe(false);
    expect(sceneGeneratePreviewInput.safeParse({ prompt: "a".repeat(2001) }).success).toBe(false);
    expect(sceneGeneratePreviewInput.safeParse({ prompt: "Valid prompt", shotCount: 1 }).success).toBe(false);
    expect(sceneGeneratePreviewInput.safeParse({ prompt: "Valid prompt", shotCount: 11 }).success).toBe(false);
    expect(
      sceneGeneratePreviewInput.safeParse({
        prompt: "Valid prompt",
        characterVersionIds: Array.from({ length: 7 }, () => UUID_1),
      }).success,
    ).toBe(false);
    expect(sceneGeneratePreviewInput.safeParse({ prompt: "Valid prompt", ownerId: UUID_1 }).success).toBe(false);
  });

  it("enforces dialogue time ordering and bounds", () => {
    expect(
      generatedDialogueLineSchema.safeParse({
        speaker: "Kira",
        text: "Move now.",
        startMs: 1000,
        endMs: 2500,
      }).success,
    ).toBe(true);

    const badOrder = generatedDialogueLineSchema.safeParse({
      speaker: "Kira",
      text: "Move now.",
      startMs: 2500,
      endMs: 2500,
    });
    expect(badOrder.success).toBe(false);
    expect(badOrder.error?.issues[0]?.path).toEqual(["endMs"]);

    expect(generatedDialogueLineSchema.safeParse({ speaker: "Kira", text: "Hi", startMs: -1, endMs: 500 }).success).toBe(false);
    expect(generatedDialogueLineSchema.safeParse({ speaker: "Kira", text: "Hi", startMs: 0, endMs: 60_001 }).success).toBe(false);
  });

  it("validates scene blueprints strictly and rejects empty shots, bad durations, or extra fields", () => {
    const validShot = { title: "Opening", action: "Wide pan across harbor", durationMs: 4000 };
    expect(sceneGenerateCommitInput.safeParse({ blueprint: { title: "Harbor Dusk", shots: [validShot] } }).success).toBe(true);
    expect(sceneBlueprintSchema.safeParse({ title: "Empty", shots: [] }).success).toBe(false);
    expect(sceneBlueprintSchema.safeParse({ title: "Too many", shots: Array.from({ length: 11 }, () => validShot) }).success).toBe(false);
    expect(sceneBlueprintSchema.safeParse({ title: "Short shot", shots: [{ ...validShot, durationMs: 999 }] }).success).toBe(false);
    expect(
      sceneBlueprintSchema.safeParse({
        title: "Extra state field",
        before: { outfit: "coat", ownerId: UUID_1 },
        shots: [validShot],
      }).success,
    ).toBe(false);
    expect(
      sceneGenerateCommitInput.safeParse({
        blueprint: { title: "Harbor Dusk", shots: [validShot] },
        priceCents: 0,
      }).success,
    ).toBe(false);
  });
});

describe("generation/contracts", () => {
  it("detects premium tier and computes dynamic credit costs across image, video, and audio models", () => {
    expect(isPremiumModel("image-wan-pro")).toBe(true);
    expect(isPremiumModel("video-veo-pro-8s")).toBe(true);
    expect(isPremiumModel("image-draft")).toBe(false);
    expect(isPremiumModel("unknown")).toBe(false);

    expect(generationCreditCost("image-draft", "x".repeat(5000))).toBe(4);
    expect(generationCreditCost("image-draft", "", 7)).toBe(7);

    // Nano Banana 2.1 scales cleanly by resolution tier (1K=9, 2K=13, 4K=28)
    expect(generationCreditCost("image-reference", "", undefined, { resolution: "1K" })).toBe(9);
    expect(generationCreditCost("image-reference", "", undefined, { resolution: "2K" })).toBe(13);
    expect(generationCreditCost("image-reference", "", undefined, { resolution: "4K" })).toBe(28);

    // Veo 3.1 Lite draft preview 4s 720p silent = 29 cr (fits inside 30 Explorer welcome credits!)
    expect(generationCreditCost("video-preview-4s", "", undefined, { durationSeconds: 4, resolution: "720p", generateAudio: false })).toBe(29);
    // Veo 3.1 Standard 8s with native audio = 784 cr ($3.20 / $0.00408 <= $0.0042/cr)
    expect(generationCreditCost("video-veo-pro-8s", "", undefined, { durationSeconds: 8, generateAudio: true })).toBe(784);
    // ElevenLabs Lip Sync: 14 cr/s with 5s minimum = 70 cr, 10s = 140 cr
    expect(generationCreditCost("video-lipsync", "", undefined, { durationSeconds: 3 })).toBe(70);
    expect(generationCreditCost("video-lipsync", "", undefined, { durationSeconds: 10 })).toBe(140);

    // voice-en base cost is 42 per 1000 Unicode code points (minimum 1 chunk)
    expect(generationCreditCost("voice-en", "")).toBe(42);
    expect(generationCreditCost("voice-en", "a".repeat(1000))).toBe(42);
    expect(generationCreditCost("voice-en", "a".repeat(1001))).toBe(84);
    // 1000 surrogate-pair emojis have UTF-16 length 2000, but 1000 code points
    expect(generationCreditCost("voice-en", "🔥".repeat(1000))).toBe(42);
    expect(generationCreditCost("unknown-model")).toBe(1);
  });

  it("accepts valid quote inputs across image, video, audio, and LLM models", () => {
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "image-draft",
        kind: "image",
        parameters: { prompt: "Ancient bridge in mist" },
      }).success,
    ).toBe(true);
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "image-reference",
        kind: "image",
        referenceVersionIds: [UUID_2],
        parameters: { characterVersionId: UUID_3, resolution: "2K" },
      }).success,
    ).toBe(true);
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "voice-en",
        kind: "audio",
        parameters: { text: "Welcome to the citadel.", language: "en" },
      }).success,
    ).toBe(true);
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "video-wan-standard",
        kind: "video",
        referenceVersionIds: [UUID_2],
        providerProcessingAccepted: true,
        parameters: { prompt: "Camera dollies forward", durationSeconds: 5 },
      }).success,
    ).toBe(true);
  });

  it("rejects tampered, mismatched, and invalid quote inputs", () => {
    expect(quoteInput.safeParse({ universeId: UUID_1, modelCode: "made-up-model", kind: "image", parameters: { prompt: "Test" } }).success).toBe(false);
    expect(quoteInput.safeParse({ universeId: UUID_1, modelCode: "image-draft", kind: "video", parameters: { prompt: "Test" } }).success).toBe(false);
    expect(quoteInput.safeParse({ universeId: UUID_1, modelCode: "image-draft", kind: "image", referenceVersionIds: [UUID_2], parameters: { prompt: "No refs allowed" } }).success).toBe(false);
    expect(quoteInput.safeParse({ universeId: UUID_1, modelCode: "video-wan-standard", kind: "video", referenceVersionIds: [UUID_2, UUID_3, UUID_1, UUID_2, UUID_3, UUID_1], parameters: { prompt: "Exceeds max 5 refs" } }).success).toBe(false);
    expect(quoteInput.safeParse({ universeId: UUID_1, modelCode: "voice-en", kind: "audio", parameters: { prompt: "Should use text instead" } }).success).toBe(false);
    expect(quoteInput.safeParse({ universeId: UUID_1, modelCode: "voice-en", kind: "audio", parameters: { text: "Hello", language: "id" } }).success).toBe(false);
    expect(quoteInput.safeParse({ universeId: UUID_1, modelCode: "image-draft", kind: "image", parameters: { text: "Not allowed on image" } }).success).toBe(false);
    expect(quoteInput.safeParse({ universeId: UUID_1, modelCode: "image-draft", kind: "image", parameters: { prompt: "Bad lang", language: "en" } }).success).toBe(false);
    expect(quoteInput.safeParse({ universeId: UUID_1, modelCode: "image-draft", kind: "image", parameters: { prompt: "   " } }).success).toBe(false);
    expect(quoteInput.safeParse({ universeId: UUID_1, modelCode: "image-draft", kind: "image", providerProcessingAccepted: false, parameters: { prompt: "Test" } }).success).toBe(false);
    expect(quoteInput.safeParse({ universeId: UUID_1, modelCode: "image-draft", kind: "image", parameters: { prompt: "Test", customLookIndex: 48 } }).success).toBe(false);
    expect(quoteInput.safeParse({ universeId: UUID_1, modelCode: "image-draft", kind: "image", ownerId: UUID_2, creditAmount: 0, parameters: { prompt: "Test" } }).success).toBe(false);
  });

  it("validates jobInput, idempotencyKey, and pageInput boundaries", () => {
    const validHash = "a".repeat(64);
    expect(jobInput.parse({ quoteId: UUID_1 })).toEqual({ quoteId: UUID_1, acknowledgedWarningIds: [] });
    expect(jobInput.safeParse({ quoteId: UUID_1, acknowledgedWarningIds: [validHash] }).success).toBe(true);
    expect(jobInput.safeParse({ quoteId: UUID_1, acknowledgedWarningIds: ["A".repeat(64)] }).success).toBe(false);
    expect(jobInput.safeParse({ quoteId: UUID_1, acknowledgedWarningIds: ["abc"] }).success).toBe(false);
    expect(jobInput.safeParse({ quoteId: UUID_1, ownerId: UUID_2 }).success).toBe(false);

    expect(idempotencyKey.safeParse("a").success).toBe(true);
    expect(idempotencyKey.safeParse("charslot:123.abc_def-456").success).toBe(true);
    expect(idempotencyKey.safeParse("k".repeat(128)).success).toBe(true);
    expect(idempotencyKey.safeParse("").success).toBe(false);
    expect(idempotencyKey.safeParse("k".repeat(129)).success).toBe(false);
    expect(idempotencyKey.safeParse("bad key").success).toBe(false);
    expect(idempotencyKey.safeParse("bad/key").success).toBe(false);

    expect(pageInput.parse({})).toEqual({ limit: 20 });
    expect(pageInput.parse({ limit: "50", cursor: UUID_1 })).toEqual({ limit: 50, cursor: UUID_1 });
    expect(pageInput.safeParse({ limit: 0 }).success).toBe(false);
    expect(pageInput.safeParse({ limit: 101 }).success).toBe(false);
  });
});

describe("generation/providers/llm", () => {
  it("defaults to mock and strictly supports only mock or live (zero OpenRouter)", () => {
    vi.stubEnv("AI_PROVIDER_MODE", "mock");
    vi.stubEnv("AI_LLM_PROVIDER_MODE", "");
    expect(getLlmProviderMode()).toBe("mock");

    vi.stubEnv("AI_LLM_PROVIDER_MODE", "  Live  ");
    expect(getLlmProviderMode()).toBe("live");

    vi.stubEnv("AI_LLM_PROVIDER_MODE", "openrouter");
    expect(getLlmProviderMode()).toBe("mock");

    vi.stubEnv("AI_PROVIDER_MODE", "live");
    vi.stubEnv("AI_LLM_PROVIDER_MODE", "");
    expect(getLlmProviderMode()).toBe("live");

    vi.stubEnv("AI_LLM_PROVIDER_MODE", "mock");
    expect(getLlmProviderMode()).toBe("mock");
  });
});

describe("generation/budget", () => {
  it("reads configuredModelCost for enabled models with valid positive safe-integer micro-USD values", () => {
    vi.stubEnv("AI_ENABLED_MODELS", " image-draft , video-preview-4s ");
    vi.stubEnv("AI_COST_MICRO_USD_IMAGE_DRAFT", "15000");
    expect(configuredModelCost("image-draft")).toBe(15000);
    expect(configuredModelCost("image-reference")).toBeNull();

    vi.stubEnv("AI_COST_MICRO_USD_IMAGE_DRAFT", "0");
    expect(configuredModelCost("image-draft")).toBeNull();
    vi.stubEnv("AI_COST_MICRO_USD_IMAGE_DRAFT", "-5");
    expect(configuredModelCost("image-draft")).toBeNull();
    vi.stubEnv("AI_COST_MICRO_USD_IMAGE_DRAFT", "12.5");
    expect(configuredModelCost("image-draft")).toBeNull();
    vi.stubEnv("AI_COST_MICRO_USD_IMAGE_DRAFT", "100000000001");
    expect(configuredModelCost("image-draft")).toBeNull();
  });

  it("computes scaled budgetQuoteForProvider & llmBudgetQuote and fails closed when disabled or over cap", () => {
    vi.stubEnv("AI_ENABLED_MODELS", "voice-en");
    vi.stubEnv("AI_COST_MICRO_USD_VOICE_EN", "150000");
    vi.stubEnv("ELEVENLABS_MAX_JOB_MICRO_USD", "350000");

    expect(budgetQuoteForProvider({ provider: "elevenlabs", code: "voice-en", credits: 84 })).toBe(300_000);
    expect(budgetQuoteForProvider({ provider: "elevenlabs", code: "voice-en", credits: 42 })).toBe(150_000);

    expect(() =>
      budgetQuoteForProvider({ provider: "elevenlabs", code: "voice-en", credits: 126 }),
    ).toThrowError(
      expect.objectContaining({ status: 503, code: "MODEL_DISABLED", messageKey: "errors.modelDisabled" }),
    );

    vi.stubEnv("ELEVENLABS_MAX_JOB_MICRO_USD", "");
    vi.stubEnv("AI_MAX_JOB_MICRO_USD", "");
    expect(() =>
      budgetQuoteForProvider({ provider: "elevenlabs", code: "voice-en", credits: 42 }),
    ).toThrowError(expect.objectContaining({ status: 503, code: "MODEL_DISABLED" }));

    vi.stubEnv("ALIBABA_MAX_JOB_MICRO_USD", "50000");
    expect(llmBudgetQuote(1000, 2, "alibaba")).toBe(2000);
    expect(() => llmBudgetQuote(30000, 2, "alibaba")).toThrowError(
      expect.objectContaining({ status: 503, code: "PROVIDER_BUDGET_UNAVAILABLE" }),
    );
  });
});
