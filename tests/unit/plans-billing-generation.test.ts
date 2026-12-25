import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-error";
import {
  changePlanInput,
  checkoutInput,
  paymentAction,
  renewalInput,
} from "@/modules/billing/contracts";
import { budgetQuote, configuredModelCost } from "@/modules/generation/budget";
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
import {
  isModelAllowedForPlan,
  planLimits,
  plansCatalog,
  requiredPlanForModel,
} from "@/modules/plans/catalog";
import { enforceCount } from "@/modules/plans/entitlements";
import {
  displayCurrencyForLocale,
  localizedPrice,
  USD_TO_IDR_RATE,
} from "@/modules/plans/pricing-display";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("plans/pricing-display", () => {
  it("selects IDR only for the id locale and USD otherwise", () => {
    expect(displayCurrencyForLocale("id")).toBe("IDR");
    expect(displayCurrencyForLocale("en")).toBe("USD");
    expect(displayCurrencyForLocale("fr")).toBe("USD");
  });

  it("converts cents to rounded IDR and exact USD with expected formatting options", () => {
    expect(localizedPrice(900, "id")).toEqual({
      amount: Math.round(9 * USD_TO_IDR_RATE),
      currency: "IDR",
      prefix: "Rp",
      options: {
        style: "currency",
        currency: "IDR",
        currencyDisplay: "symbol",
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      },
      numberOptions: { maximumFractionDigits: 0 },
    });

    const usd = localizedPrice(1950, "en");
    expect(usd.amount).toBe(19.5);
    expect(usd.currency).toBe("USD");
    expect(usd.prefix).toBe("USD");
    expect(usd.options.minimumFractionDigits).toBe(0);
    expect(usd.options.maximumFractionDigits).toBe(2);

    expect(localizedPrice(0, "id").amount).toBe(0);
    expect(localizedPrice(0, "en").amount).toBe(0);
  });
});

describe("plans/catalog", () => {
  it("validates every catalog plan and keeps tier prices and quotas monotonically non-decreasing", () => {
    expect(plansCatalog.map((p) => p.code)).toEqual(["explorer", "starter", "creator", "studio"]);

    for (const plan of plansCatalog) {
      expect(planLimits.safeParse(plan.limits).success).toBe(true);
    }

    for (let i = 1; i < plansCatalog.length; i++) {
      const prev = plansCatalog[i - 1];
      const curr = plansCatalog[i];
      expect(curr.priceCents).toBeGreaterThan(prev.priceCents);
      expect(curr.limits.universes).toBeGreaterThanOrEqual(prev.limits.universes);
      expect(curr.limits.credits).toBeGreaterThanOrEqual(prev.limits.credits);
      expect(curr.limits.storageBytes).toBeGreaterThanOrEqual(prev.limits.storageBytes);
      expect(curr.limits.jobs).toBeGreaterThanOrEqual(prev.limits.jobs);
      expect(curr.limits.monthlyLlmCalls).toBeGreaterThanOrEqual(prev.limits.monthlyLlmCalls);
      expect(curr.limits.renders).toBeGreaterThanOrEqual(prev.limits.renders);
    }
  });

  it("applies safe defaults in planLimits and rejects negative or fractional counts", () => {
    const parsed = planLimits.parse({
      universes: 1,
      characters: 1,
      locations: 1,
      stories: 1,
      scenes: 1,
      shots: 1,
      storageBytes: 0,
      versions: 1,
      jobs: 1,
      credits: 0,
      creditPeriod: "once",
      renders: 0,
      maxRenderSeconds: 0,
      maxRenderHeight: 0,
      fullReferenceKit: false,
      advancedContinuity: false,
      standardVideo: false,
      premiumGeneration: false,
      individualShotRegeneration: false,
      sequencer: false,
      priorityQueue: false,
    });
    expect(parsed.monthlyLlmCalls).toBe(20);
    expect(parsed.modelMonthlyCaps).toEqual({});
    expect(parsed.allowedModelCodes).toContain("image-draft");

    expect(planLimits.safeParse({ ...parsed, credits: -1 }).success).toBe(false);
    expect(planLimits.safeParse({ ...parsed, universes: 1.5 }).success).toBe(false);
  });

  it("checks model entitlement and resolves the lowest required plan", () => {
    const explorer = plansCatalog[0].limits;
    expect(isModelAllowedForPlan(explorer, "image-draft")).toBe(true);
    expect(isModelAllowedForPlan(explorer, "image-premium")).toBe(false);
    expect(isModelAllowedForPlan({ ...explorer, allowedModelCodes: [] }, "image-draft")).toBe(false);

    expect(requiredPlanForModel("image-draft")).toBe("explorer");
    expect(requiredPlanForModel("image-reference")).toBe("starter");
    expect(requiredPlanForModel("image-premium")).toBe("creator");
    expect(requiredPlanForModel("llm-claude-sonnet")).toBe("studio");
    expect(requiredPlanForModel("nonexistent-model")).toBeNull();
  });
});

describe("plans/entitlements", () => {
  it("allows counts strictly below the limit and throws 403 PLAN_LIMIT_REACHED at or above it", () => {
    expect(() => enforceCount(0, 1)).not.toThrow();
    expect(() => enforceCount(2, 3)).not.toThrow();

    for (const [used, limit] of [
      [3, 3],
      [4, 3],
      [0, 0],
    ] as const) {
      let caught: unknown;
      try {
        enforceCount(used, limit);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ApiError);
      expect(caught).toMatchObject({
        status: 403,
        code: "PLAN_LIMIT_REACHED",
        messageKey: "errors.planLimit",
      });
    }
  });
});

describe("billing/contracts", () => {
  it("accepts valid subscription and top-up checkouts and trims voucher codes", () => {
    expect(
      checkoutInput.parse({ kind: "subscription", code: "creator", voucherCode: "  SAVE10  " }),
    ).toEqual({ kind: "subscription", code: "creator", voucherCode: "SAVE10" });

    expect(checkoutInput.parse({ kind: "topup", code: "large" })).toEqual({
      kind: "topup",
      code: "large",
    });
  });

  it("rejects free tier, mismatched kind/code, bad voucher length, and tampered extra fields", () => {
    expect(checkoutInput.safeParse({ kind: "subscription", code: "explorer" }).success).toBe(false);
    expect(checkoutInput.safeParse({ kind: "subscription", code: "small" }).success).toBe(false);
    expect(checkoutInput.safeParse({ kind: "topup", code: "starter" }).success).toBe(false);
    expect(
      checkoutInput.safeParse({ kind: "subscription", code: "starter", voucherCode: " ab " })
        .success,
    ).toBe(false);
    expect(
      checkoutInput.safeParse({
        kind: "subscription",
        code: "starter",
        voucherCode: "A".repeat(33),
      }).success,
    ).toBe(false);
    expect(
      checkoutInput.safeParse({ kind: "subscription", code: "starter", ownerId: UUID_1 }).success,
    ).toBe(false);
    expect(
      checkoutInput.safeParse({ kind: "topup", code: "small", priceCents: 1, credits: 99999 })
        .success,
    ).toBe(false);
  });

  it("strictly validates paymentAction, changePlanInput, and renewalInput", () => {
    expect(paymentAction.safeParse({ action: "confirm" }).success).toBe(true);
    expect(paymentAction.safeParse({ action: "charge" }).success).toBe(false);
    expect(paymentAction.safeParse({ action: "confirm", ownerId: UUID_1 }).success).toBe(false);

    expect(changePlanInput.safeParse({ code: "studio" }).success).toBe(true);
    expect(changePlanInput.safeParse({ code: "explorer" }).success).toBe(false);
    expect(changePlanInput.safeParse({ code: "creator", priceCents: 0 }).success).toBe(false);

    expect(renewalInput.safeParse({ periodEnd: "2026-12-31T23:59:59.000Z" }).success).toBe(true);
    expect(renewalInput.safeParse({ periodEnd: "2026-12-31" }).success).toBe(false);
    expect(renewalInput.safeParse({ periodEnd: "2026-12-31T23:59:59.000Z", ownerId: UUID_1 }).success).toBe(
      false,
    );
  });
});

describe("generation/model-brand", () => {
  it("resolves brands across code aliases, endpoints, and display names with precedence", () => {
    expect(getModelBrand("llm-claude-sonnet").id).toBe("claude");
    expect(getModelBrand("custom", "anthropic/claude-haiku").id).toBe("claude");
    expect(getModelBrand("custom", null, "DeepSeek V3").id).toBe("deepseek");
    expect(getModelBrand("voice-id").id).toBe("elevenlabs");
    expect(getModelBrand("video-premium-10s").id).toBe("kling");
    expect(getModelBrand("video-omni-5s").id).toBe("bytedance");
    expect(getModelBrand("custom", "fal-ai/gpt-image-1.5").id).toBe("openai");
    expect(getModelBrand("image-reference").id).toBe("gemini");
    expect(getModelBrand("image-draft").id).toBe("flux");
    expect(getModelBrand("unknown-code", "unknown/model", "Unknown").id).toBe("gemini");
  });
});

describe("generation/scene-contracts", () => {
  it("applies preview defaults and enforces prompt, shotCount, character limits, and strict keys", () => {
    const parsed = sceneGeneratePreviewInput.parse({ prompt: "  A lantern lights the dock  " });
    expect(parsed).toMatchObject({
      prompt: "A lantern lights the dock",
      modelCode: "llm-deepseek-v3",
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
    expect(sceneGeneratePreviewInput.safeParse({ prompt: "Valid prompt", shotCount: 1 }).success).toBe(
      false,
    );
    expect(sceneGeneratePreviewInput.safeParse({ prompt: "Valid prompt", shotCount: 11 }).success).toBe(
      false,
    );
    expect(
      sceneGeneratePreviewInput.safeParse({
        prompt: "Valid prompt",
        characterVersionIds: Array.from({ length: 7 }, () => UUID_1),
      }).success,
    ).toBe(false);
    expect(
      sceneGeneratePreviewInput.safeParse({ prompt: "Valid prompt", ownerId: UUID_1 }).success,
    ).toBe(false);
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

    expect(
      generatedDialogueLineSchema.safeParse({
        speaker: "Kira",
        text: "Hi",
        startMs: -1,
        endMs: 500,
      }).success,
    ).toBe(false);
    expect(
      generatedDialogueLineSchema.safeParse({
        speaker: "Kira",
        text: "Hi",
        startMs: 0,
        endMs: 60_001,
      }).success,
    ).toBe(false);
  });

  it("validates scene blueprints strictly and rejects empty shots, bad durations, or extra fields", () => {
    const validShot = { title: "Opening", action: "Wide pan across harbor", durationMs: 4000 };
    expect(
      sceneGenerateCommitInput.safeParse({
        blueprint: { title: "Harbor Dusk", shots: [validShot] },
      }).success,
    ).toBe(true);

    expect(sceneBlueprintSchema.safeParse({ title: "Empty", shots: [] }).success).toBe(false);
    expect(
      sceneBlueprintSchema.safeParse({
        title: "Too many",
        shots: Array.from({ length: 11 }, () => validShot),
      }).success,
    ).toBe(false);
    expect(
      sceneBlueprintSchema.safeParse({
        title: "Short shot",
        shots: [{ ...validShot, durationMs: 999 }],
      }).success,
    ).toBe(false);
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
  it("detects premium tier and computes audio credit cost by Unicode code point length", () => {
    expect(isPremiumModel("image-premium")).toBe(true);
    expect(isPremiumModel("video-premium-5s")).toBe(true);
    expect(isPremiumModel("image-draft")).toBe(false);
    expect(isPremiumModel("unknown")).toBe(false);

    expect(generationCreditCost("image-draft", "x".repeat(5000))).toBe(2);
    expect(generationCreditCost("image-draft", "", 7)).toBe(7);

    // voice-en base cost is 25 per 1000 Unicode code points (minimum 1 chunk)
    expect(generationCreditCost("voice-en", "")).toBe(25);
    expect(generationCreditCost("voice-en", "a".repeat(1000))).toBe(25);
    expect(generationCreditCost("voice-en", "a".repeat(1001))).toBe(50);
    // 1000 surrogate-pair emojis have UTF-16 length 2000, but 1000 code points
    expect(generationCreditCost("voice-en", "🔥".repeat(1000))).toBe(25);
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

    // Reference image allows entity grounding without explicit prompt
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "image-reference",
        kind: "image",
        referenceVersionIds: [UUID_2],
        parameters: { characterVersionId: UUID_3 },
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
        modelCode: "video-5s",
        kind: "video",
        referenceVersionIds: [UUID_2],
        providerProcessingAccepted: true,
        parameters: { prompt: "Camera dollies forward" },
      }).success,
    ).toBe(true);
  });

  it("rejects tampered, mismatched, and invalid quote inputs", () => {
    // Unknown model & kind mismatch
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "made-up-model",
        kind: "image",
        parameters: { prompt: "Test" },
      }).success,
    ).toBe(false);
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "image-draft",
        kind: "video",
        parameters: { prompt: "Test" },
      }).success,
    ).toBe(false);

    // Reference count bounds
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "image-reference",
        kind: "image",
        referenceVersionIds: [],
        parameters: { prompt: "Needs a ref" },
      }).success,
    ).toBe(false);
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "image-draft",
        kind: "image",
        referenceVersionIds: [UUID_2],
        parameters: { prompt: "No refs allowed" },
      }).success,
    ).toBe(false);
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "video-5s",
        kind: "video",
        referenceVersionIds: [UUID_2, UUID_3],
        parameters: { prompt: "Max 1 ref" },
      }).success,
    ).toBe(false);

    // Audio vs non-audio text & language constraints
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "voice-en",
        kind: "audio",
        parameters: { prompt: "Should use text instead" },
      }).success,
    ).toBe(false);
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "voice-en",
        kind: "audio",
        parameters: { text: "Hello", language: "id" },
      }).success,
    ).toBe(false);
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "image-draft",
        kind: "image",
        parameters: { text: "Not allowed on image" },
      }).success,
    ).toBe(false);
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "image-draft",
        kind: "image",
        parameters: { prompt: "Bad lang", language: "en" },
      }).success,
    ).toBe(false);

    // Empty parameters, bad consent flag, customLookIndex bounds, and strictObject keys
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "image-draft",
        kind: "image",
        parameters: { prompt: "   " },
      }).success,
    ).toBe(false);
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "image-draft",
        kind: "image",
        providerProcessingAccepted: false,
        parameters: { prompt: "Test" },
      }).success,
    ).toBe(false);
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "image-draft",
        kind: "image",
        parameters: { prompt: "Test", customLookIndex: 48 },
      }).success,
    ).toBe(false);
    expect(
      quoteInput.safeParse({
        universeId: UUID_1,
        modelCode: "image-draft",
        kind: "image",
        ownerId: UUID_2,
        creditAmount: 0,
        parameters: { prompt: "Test" },
      }).success,
    ).toBe(false);
  });

  it("validates jobInput, idempotencyKey, and pageInput boundaries", () => {
    const validHash = "a".repeat(64);
    expect(jobInput.parse({ quoteId: UUID_1 })).toEqual({
      quoteId: UUID_1,
      acknowledgedWarningIds: [],
    });
    expect(jobInput.safeParse({ quoteId: UUID_1, acknowledgedWarningIds: [validHash] }).success).toBe(
      true,
    );
    expect(
      jobInput.safeParse({ quoteId: UUID_1, acknowledgedWarningIds: ["A".repeat(64)] }).success,
    ).toBe(false);
    expect(jobInput.safeParse({ quoteId: UUID_1, acknowledgedWarningIds: ["abc"] }).success).toBe(
      false,
    );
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
  it("defaults to mock when no LLM mode or key is configured", () => {
    vi.stubEnv("AI_LLM_PROVIDER_MODE", "");
    vi.stubEnv("OPENROUTER_API_KEY", "");
    expect(getLlmProviderMode()).toBe("mock");
  });

  it("respects explicit AI_LLM_PROVIDER_MODE trimmed and case-insensitively", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test-key");
    vi.stubEnv("AI_LLM_PROVIDER_MODE", "  Mock  ");
    expect(getLlmProviderMode()).toBe("mock");

    vi.stubEnv("AI_LLM_PROVIDER_MODE", " OpenRouter ");
    expect(getLlmProviderMode()).toBe("openrouter");

    vi.stubEnv("AI_LLM_PROVIDER_MODE", "DIRECT");
    expect(getLlmProviderMode()).toBe("direct");
  });

  it("ignores whitespace-only OPENROUTER_API_KEY and invalid mode values", () => {
    vi.stubEnv("AI_LLM_PROVIDER_MODE", "bogus");
    vi.stubEnv("OPENROUTER_API_KEY", "   ");
    expect(getLlmProviderMode()).toBe("mock");
  });

  it("C-06: stays mock when AI_PROVIDER_MODE=mock and AI_LLM_PROVIDER_MODE is unset even if OPENROUTER_API_KEY is set", () => {
    vi.stubEnv("AI_PROVIDER_MODE", "mock");
    vi.stubEnv("AI_LLM_PROVIDER_MODE", "");
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-live-looking-key");
    expect(getLlmProviderMode()).toBe("mock");
  });
});

describe("generation/budget", () => {
  it("reads configuredModelCost only for enabled models with valid positive safe-integer micro-USD values", () => {
    vi.stubEnv("FAL_ENABLED_MODELS", " image-draft , video-5s ");
    vi.stubEnv("FAL_COST_MICRO_USD_IMAGE_DRAFT", "3000");
    expect(configuredModelCost("image-draft")).toBe(3000);
    expect(configuredModelCost("image-reference")).toBeNull();

    vi.stubEnv("FAL_COST_MICRO_USD_IMAGE_DRAFT", "0");
    expect(configuredModelCost("image-draft")).toBeNull();
    vi.stubEnv("FAL_COST_MICRO_USD_IMAGE_DRAFT", "-5");
    expect(configuredModelCost("image-draft")).toBeNull();
    vi.stubEnv("FAL_COST_MICRO_USD_IMAGE_DRAFT", "12.5");
    expect(configuredModelCost("image-draft")).toBeNull();
    vi.stubEnv("FAL_COST_MICRO_USD_IMAGE_DRAFT", "100000000001");
    expect(configuredModelCost("image-draft")).toBeNull();
  });

  it("computes scaled budgetQuote and throws 503 MODEL_DISABLED when disabled, unconfigured, or over cap", () => {
    vi.stubEnv("FAL_ENABLED_MODELS", "voice-en");
    vi.stubEnv("FAL_COST_MICRO_USD_VOICE_EN", "100000");
    vi.stubEnv("FAL_MAX_JOB_MICRO_USD", "250000");

    // voice-en registry credits = 25; 50 credits => 2x unit cost
    expect(budgetQuote("voice-en", 50)).toBe(200_000);
    // explicit unitCredits overrides registry default
    expect(budgetQuote("voice-en", 50, 50)).toBe(100_000);

    // exceeds FAL_MAX_JOB_MICRO_USD
    expect(() => budgetQuote("voice-en", 75)).toThrowError(
      expect.objectContaining({ status: 503, code: "MODEL_DISABLED", messageKey: "errors.modelDisabled" }),
    );

    // missing max job budget
    vi.stubEnv("FAL_MAX_JOB_MICRO_USD", "");
    expect(() => budgetQuote("voice-en", 25)).toThrowError(
      expect.objectContaining({ status: 503, code: "MODEL_DISABLED" }),
    );

    // model not enabled
    vi.stubEnv("FAL_MAX_JOB_MICRO_USD", "500000");
    vi.stubEnv("FAL_ENABLED_MODELS", "image-draft");
    expect(() => budgetQuote("voice-en", 25)).toThrowError(
      expect.objectContaining({ status: 503, code: "MODEL_DISABLED" }),
    );
  });
});
