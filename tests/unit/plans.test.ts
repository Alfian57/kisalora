import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-error";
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
    expect(requiredPlanForModel("audio-whisper")).toBe("starter");
    expect(requiredPlanForModel("image-premium")).toBe("creator");
    expect(requiredPlanForModel("llm-claude-sonnet")).toBe("studio");
    expect(requiredPlanForModel("nonexistent-model")).toBeNull();
  });

  it("enforces Explorer watermarked 720p/30s export and paid-only AI Auto Caption across plans", () => {
    const byCode = Object.fromEntries(plansCatalog.map((p) => [p.code, p.limits]));
    expect(byCode.explorer.renders).toBe(3);
    expect(byCode.explorer.maxRenderSeconds).toBe(30);
    expect(byCode.explorer.maxRenderHeight).toBe(720);
    expect(byCode.explorer.renderWatermark).toBe(true);
    expect(byCode.explorer.aiAutoCaption).toBe(false);
    expect(isModelAllowedForPlan(byCode.explorer, "audio-whisper")).toBe(false);

    for (const paid of ["starter", "creator", "studio"] as const) {
      expect(byCode[paid].renderWatermark).toBe(false);
      expect(byCode[paid].aiAutoCaption).toBe(true);
      expect(isModelAllowedForPlan(byCode[paid], "audio-whisper")).toBe(true);
    }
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
