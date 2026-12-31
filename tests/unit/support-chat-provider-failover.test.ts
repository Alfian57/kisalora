import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { clearLocalCacheForTests } from "@/lib/cache/cache-service";
import { modelRegistry } from "@/modules/generation/model-registry";
import type { EffectiveProviderConfig } from "@/modules/generation/providers/config-store";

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
  disabledModelCodes: new Set<string>(),
  queriedCode: "llm-gemini-flash-lite",
}));

function buildCatalogRows() {
  return modelRegistry.map((entry, idx) => ({
    id: `cat-${idx}`,
    code: entry.code,
    version: entry.version,
    active: true,
    enabled: !mockState.disabledModelCodes.has(entry.code),
    credits: entry.credits,
    kind: entry.kind,
    displayName: entry.displayName,
    provider: entry.provider,
    endpoint: entry.endpoint,
    tier: entry.tier,
    estimatedCostMicroUsd: entry.estimatedCostMicroUsd,
    capabilities: entry.capabilities,
    sortOrder: idx,
  }));
}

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

vi.mock("@/modules/generation/catalog-cache", () => ({
  listCachedActiveModelRows: vi.fn(async () => buildCatalogRows()),
  listCachedEnabledModelRows: vi.fn(async () => buildCatalogRows().filter((r) => r.enabled)),
}));

// Minimal Drizzle select mock for `resolveSupportChatRuntimeModel`'s lookup by code
const fakeDb = {
  select: () => ({
    from: () => ({
      where: async () => {
        const match = buildCatalogRows().find((r) => r.code === mockState.queriedCode);
        return match ? [match] : [];
      },
    }),
  }),
} as unknown as Database;

vi.mock("@/db/client", () => ({
  getDatabase: () => fakeDb,
}));

import { listActiveLlmModels, resolveSupportChatRuntimeModel } from "@/modules/support/settings";

describe("Support Chat Option A provider failover (Iteration 2)", () => {
  beforeEach(() => {
    clearLocalCacheForTests();
    mockState.providers.vertex.enabled = true;
    mockState.providers.alibaba.enabled = true;
    mockState.providers.elevenlabs.enabled = true;
    mockState.disabledModelCodes.clear();
    vi.stubEnv("AI_PROVIDER_MODE", "mock");
    vi.stubEnv("AI_LLM_PROVIDER_MODE", "mock");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("marks Vertex LLM models with providerEnabled=false and effectiveEnabled=false while preserving enabled flag", async () => {
    mockState.providers.vertex.enabled = false;
    const models = await listActiveLlmModels();
    const gemini = models.find((m) => m.code === "llm-gemini-flash-lite");
    const qwen = models.find((m) => m.code === "llm-qwen-flash");

    expect(gemini).toMatchObject({
      enabled: true,
      providerEnabled: false,
      effectiveEnabled: false,
    });
    expect(qwen).toMatchObject({
      enabled: true,
      providerEnabled: true,
      effectiveEnabled: true,
    });
  });

  it("fails over Vertex -> Alibaba when Vertex is disabled, Alibaba -> Vertex when Alibaba is disabled, and RAG-only when both are disabled", async () => {
    // 1. Configured Vertex model while Vertex is ON -> uses Vertex directly
    mockState.queriedCode = "llm-gemini-flash-lite";
    const normal = await resolveSupportChatRuntimeModel({
      mode: "catalog",
      modelCode: "llm-gemini-flash-lite",
      maxOutputTokens: 450,
      temperature: 0.2,
    });
    expect(normal).toMatchObject({
      mode: "catalog",
      modelCode: "llm-gemini-flash-lite",
      provider: "vertex",
      fallbackFromModelCode: null,
      fallbackReason: null,
    });

    // 2. Disable Vertex -> fails over to cheapest enabled Alibaba model (llm-qwen-flash)
    mockState.providers.vertex.enabled = false;
    const vertexOff = await resolveSupportChatRuntimeModel({
      mode: "catalog",
      modelCode: "llm-gemini-flash-lite",
      maxOutputTokens: 450,
      temperature: 0.2,
    });
    expect(vertexOff).toMatchObject({
      mode: "catalog",
      modelCode: "llm-qwen-flash",
      provider: "alibaba",
      fallbackFromModelCode: "llm-gemini-flash-lite",
      fallbackReason: "provider_disabled",
    });

    // 3. Re-enable Vertex, disable Alibaba with Alibaba configured -> fails over to Vertex llm-gemini-flash-lite
    mockState.providers.vertex.enabled = true;
    mockState.providers.alibaba.enabled = false;
    mockState.queriedCode = "llm-qwen-flash";
    const alibabaOff = await resolveSupportChatRuntimeModel({
      mode: "catalog",
      modelCode: "llm-qwen-flash",
      maxOutputTokens: 450,
      temperature: 0.2,
    });
    expect(alibabaOff).toMatchObject({
      mode: "catalog",
      modelCode: "llm-gemini-flash-lite",
      provider: "vertex",
      fallbackFromModelCode: "llm-qwen-flash",
      fallbackReason: "provider_disabled",
    });

    // 4. Disable BOTH Vertex and Alibaba -> degrades cleanly to deterministic rag_only!
    mockState.providers.vertex.enabled = false;
    mockState.providers.alibaba.enabled = false;
    const bothOff = await resolveSupportChatRuntimeModel({
      mode: "catalog",
      modelCode: "llm-qwen-flash",
      maxOutputTokens: 450,
      temperature: 0.2,
    });
    expect(bothOff).toMatchObject({
      mode: "rag_only",
      fallbackFromModelCode: "llm-qwen-flash",
      fallbackReason: "provider_disabled",
    });

    // 5. Re-enable Alibaba -> seamlessly returns to original configured llm-qwen-flash!
    mockState.providers.alibaba.enabled = true;
    const recovered = await resolveSupportChatRuntimeModel({
      mode: "catalog",
      modelCode: "llm-qwen-flash",
      maxOutputTokens: 450,
      temperature: 0.2,
    });
    expect(recovered).toMatchObject({
      mode: "catalog",
      modelCode: "llm-qwen-flash",
      provider: "alibaba",
      fallbackFromModelCode: null,
      fallbackReason: null,
    });
  });

  it("handles per-model disable gracefully (fails over to next enabled LLM on same or other provider)", async () => {
    mockState.queriedCode = "llm-qwen-flash";
    mockState.disabledModelCodes.add("llm-qwen-flash");
    const res = await resolveSupportChatRuntimeModel({
      mode: "catalog",
      modelCode: "llm-qwen-flash",
      maxOutputTokens: 450,
      temperature: 0.2,
    });
    expect(res).toMatchObject({
      mode: "catalog",
      modelCode: "llm-gemini-flash-lite",
      provider: "vertex",
      fallbackFromModelCode: "llm-qwen-flash",
      fallbackReason: "model_disabled",
    });
  });
});
