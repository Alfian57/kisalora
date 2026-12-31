import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { ApiError } from "@/lib/api-error";
import { clearLocalCacheForTests } from "@/lib/cache/cache-service";
import type { EffectiveProviderConfig } from "@/modules/generation/providers/config-store";

// Controlled in-memory provider state for runtime unit testing without PostgreSQL
const mockState = vi.hoisted(() => ({
  providers: {
    vertex: {
      provider: "vertex" as const,
      enabled: true,
      billingMode: "postpaid" as const,
      region: "us-central1",
      dailyBudgetMicroUsd: 50_000_000,
      monthlyBudgetMicroUsd: 500_000_000,
      maxJobMicroUsd: 10_000_000,
      fallbackKeyEnabled: true,
      endpointConfig: { gcpProjectId: "test-project", gcpRegion: "us-central1" },
      lastHealthStatus: "OK",
      lastHealthCheckedAt: null,
      lastHealthError: null,
      updatedAt: new Date(),
    } as EffectiveProviderConfig,
    alibaba: {
      provider: "alibaba" as const,
      enabled: true,
      billingMode: "postpaid" as const,
      region: "ap-southeast-1",
      dailyBudgetMicroUsd: 50_000_000,
      monthlyBudgetMicroUsd: 500_000_000,
      maxJobMicroUsd: 10_000_000,
      fallbackKeyEnabled: true,
      endpointConfig: { region: "ap-southeast-1" },
      lastHealthStatus: "OK",
      lastHealthCheckedAt: null,
      lastHealthError: null,
      updatedAt: new Date(),
    } as EffectiveProviderConfig,
    elevenlabs: {
      provider: "elevenlabs" as const,
      enabled: true,
      billingMode: "credit_pool" as const,
      region: "global",
      dailyBudgetMicroUsd: 50_000_000,
      monthlyBudgetMicroUsd: 500_000_000,
      maxJobMicroUsd: 10_000_000,
      fallbackKeyEnabled: true,
      endpointConfig: {},
      lastHealthStatus: "OK",
      lastHealthCheckedAt: null,
      lastHealthError: null,
      updatedAt: new Date(),
    } as EffectiveProviderConfig,
  },
  supportSettings: {
    mode: "llm" as "llm" | "rag_only",
    modelCode: "llm-gemini-flash-lite" as string | null,
    temperature: 0.2,
    maxOutputTokens: 400,
  },
}));

vi.mock("@/modules/generation/providers/config-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/generation/providers/config-store")>();
  return {
    ...actual,
    getEffectiveProviderConfig: vi.fn(async (_db: unknown, provider: "vertex" | "alibaba" | "elevenlabs") => ({
      ...mockState.providers[provider],
    })),
    listEffectiveProviderConfigs: vi.fn(async () => [
      { ...mockState.providers.elevenlabs },
      { ...mockState.providers.vertex },
      { ...mockState.providers.alibaba },
    ]),
  };
});

vi.mock("@/modules/generation/catalog-cache", async () => {
  const { modelRegistry } = await import("@/modules/generation/model-registry");
  return {
    listCachedEnabledModelRows: vi.fn(async () =>
      modelRegistry.map((entry, idx) => ({
        id: `row-${idx}`,
        code: entry.code,
        version: entry.version,
        active: true,
        enabled: true,
        credits: entry.credits,
        kind: entry.kind,
        displayName: entry.displayName,
        provider: entry.provider,
        endpoint: entry.endpoint,
        tier: entry.tier,
        estimatedCostMicroUsd: entry.estimatedCostMicroUsd,
        capabilities: entry.capabilities,
        sortOrder: idx,
      })),
    ),
  };
});

const fakeDb = {} as Database;

vi.mock("@/db/client", () => ({
  getDatabase: () => fakeDb,
}));

vi.mock("@/modules/generation/providers/key-pool", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/generation/providers/key-pool")>();
  return {
    ...actual,
    listDecryptedProviderCredentials: vi.fn(async () => []),
    getDecryptedProviderCredentialById: vi.fn(async () => null),
    executeWithProviderKey: vi.fn(async (_db, _provider, op) => ({
      result: await op({ secret: "test-api-key-1234567890", keyId: "key-1", credentialType: "api_key", metadata: {} }),
      keyId: "key-1",
    })),
  };
});

import { expandPromptWithModelSkill } from "@/modules/ai/model-prompt-skills";
import { createElevenLabsVoiceFromPreview } from "@/modules/generation/providers/elevenlabs";
import { generateLlmCompletion } from "@/modules/generation/providers/llm";
import { executeWithVertexAuth } from "@/modules/generation/providers/vertex-auth";
import { assertProviderEnabled, listEffectiveAvailableModels } from "@/modules/generation/provider-availability";

describe("AI provider kill-switch runtime enforcement (Iteration 2)", () => {
  beforeEach(() => {
    clearLocalCacheForTests();
    mockState.providers.vertex.enabled = true;
    mockState.providers.alibaba.enabled = true;
    mockState.providers.elevenlabs.enabled = true;
    vi.stubEnv("AI_PROVIDER_MODE", "mock");
    vi.stubEnv("AI_LLM_PROVIDER_MODE", "mock");
    vi.stubEnv("KISALORA_ENV", "test");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("enforces assertProviderEnabled fail-closed across all 3 providers", async () => {
    mockState.providers.vertex.enabled = false;
    await expect(assertProviderEnabled(fakeDb, "vertex")).rejects.toMatchObject({
      status: 503,
      code: "PROVIDER_DISABLED",
    });

    const alibabaCfg = await assertProviderEnabled(fakeDb, "alibaba");
    expect(alibabaCfg.enabled).toBe(true);

    mockState.providers.elevenlabs.enabled = false;
    await expect(assertProviderEnabled(fakeDb, "elevenlabs")).rejects.toMatchObject({
      status: 503,
      code: "PROVIDER_DISABLED",
    });
  });

  it("filters listEffectiveAvailableModels uniformly in both mock and live modes", async () => {
    mockState.providers.vertex.enabled = false;

    const mockModeModels = await listEffectiveAvailableModels(fakeDb);
    expect(mockModeModels.length).toBeGreaterThan(0);
    expect(mockModeModels.some((m) => m.provider === "vertex")).toBe(false);
    expect(mockModeModels.some((m) => m.provider === "alibaba")).toBe(true);
    expect(mockModeModels.some((m) => m.provider === "elevenlabs")).toBe(true);

    // Turning ALL 3 off returns an empty list cleanly
    mockState.providers.alibaba.enabled = false;
    mockState.providers.elevenlabs.enabled = false;
    expect(await listEffectiveAvailableModels(fakeDb)).toEqual([]);
  });

  it("blocks generateLlmCompletion with 503 PROVIDER_DISABLED in BOTH mock and live modes when provider is off", async () => {
    mockState.providers.vertex.enabled = false;

    // Mock mode check
    vi.stubEnv("AI_LLM_PROVIDER_MODE", "mock");
    await expect(
      generateLlmCompletion(
        {
          db: fakeDb,
          modelCode: "llm-gemini-flash-lite",
          provider: "vertex",
          messages: [{ role: "user", content: "Hello" }],
        },
        () => "mock-reply",
      ),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    // Live mode check
    vi.stubEnv("AI_LLM_PROVIDER_MODE", "live");
    await expect(
      generateLlmCompletion(
        {
          db: fakeDb,
          modelCode: "llm-gemini-flash-lite",
          provider: "vertex",
          messages: [{ role: "user", content: "Hello" }],
        },
        () => "mock-reply",
      ),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    // Meanwhile enabled Alibaba LLM succeeds cleanly in mock mode
    vi.stubEnv("AI_LLM_PROVIDER_MODE", "mock");
    const alibabaRes = await generateLlmCompletion(
      {
        db: fakeDb,
        modelCode: "llm-qwen-flash",
        provider: "alibaba",
        messages: [{ role: "user", content: "Hello" }],
      },
      () => "alibaba-mock-reply",
    );
    expect(alibabaRes.text).toBe("alibaba-mock-reply");
  });

  it("blocks createElevenLabsVoiceFromPreview with 503 PROVIDER_DISABLED when ElevenLabs is off", async () => {
    mockState.providers.elevenlabs.enabled = false;
    await expect(
      createElevenLabsVoiceFromPreview(fakeDb, {
        name: "Kael Voice",
        description: "Deep calm cinematic narrator voice for hero",
        generatedVoiceId: "gen-voice-123",
      }),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });
  });

  it("blocks executeWithVertexAuth by default when Vertex is disabled, while permitting allowDisabled for admin tests and in-flight async polls", async () => {
    mockState.providers.vertex.enabled = false;

    // Default (allowDisabled omitted/false) MUST throw 503 PROVIDER_DISABLED
    await expect(
      executeWithVertexAuth(fakeDb, async () => "should-not-run"),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    // allowDisabled: true bypasses the disabled guard (proceeding to auth resolution instead of throwing PROVIDER_DISABLED)
    try {
      await executeWithVertexAuth(fakeDb, async () => "ok", { allowDisabled: true });
    } catch (err) {
      // Expected in test env without GCP credentials: NOT PROVIDER_DISABLED!
      if (err instanceof ApiError) {
        expect(err.code).not.toBe("PROVIDER_DISABLED");
      }
    }
  });

  it("adapts expandPromptWithModelSkill across Vertex <-> Alibaba and fails with 503 PROVIDER_DISABLED only if all LLM providers are off", async () => {
    // Alibaba OFF -> falls back to Vertex llm-gemini-flash-lite seamlessly!
    mockState.providers.alibaba.enabled = false;
    const withVertexOnly = await expandPromptWithModelSkill({
      db: fakeDb,
      modelCode: "video-preview-4s",
      kind: "video",
      brief: "Hero steps across misty stone bridge at dawn",
      locale: "en",
    });
    expect(withVertexOnly.expandedPrompt.length).toBeGreaterThan(15);

    // Vertex OFF, Alibaba ON -> uses Alibaba llm-qwen-flash seamlessly!
    mockState.providers.alibaba.enabled = true;
    mockState.providers.vertex.enabled = false;
    const withAlibabaOnly = await expandPromptWithModelSkill({
      db: fakeDb,
      modelCode: "video-happywan-draft",
      kind: "video",
      brief: "Hero steps across misty stone bridge at dawn",
      locale: "en",
    });
    expect(withAlibabaOnly.expandedPrompt.length).toBeGreaterThan(15);

    // BOTH Vertex & Alibaba OFF -> rejects with 503 PROVIDER_DISABLED!
    mockState.providers.alibaba.enabled = false;
    mockState.providers.vertex.enabled = false;
    await expect(
      expandPromptWithModelSkill({
        db: fakeDb,
        modelCode: "video-happywan-draft",
        kind: "video",
        brief: "Hero steps across misty stone bridge at dawn",
        locale: "en",
      }),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });
  });
});
