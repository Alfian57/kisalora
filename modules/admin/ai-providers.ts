import "server-only";
import { and, count, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db/connect";
import { generationModelCatalog, providerApiKeys } from "@/db/schema";
import { getGenerationProviderMode } from "@/lib/config";
import { sanitizeProviderErrorMessage } from "@/lib/crypto/secrets";
import { isAdminReauthActive } from "@/lib/auth/admin-reauth";
import { recordConfigAudit } from "@/modules/admin/audit-writer";
import { getAllProvidersSpendSummary, type ProviderSpendSummary } from "@/modules/generation/budget";
import { activeAiProviders, type ActiveAiProvider } from "@/modules/generation/model-registry";
import { testAlibabaConnection } from "@/modules/generation/providers/alibaba";
import {
  buildAlibabaApiBaseUrl,
  buildElevenLabsApiBaseUrl,
  buildVertexApiBaseUrl,
  listEffectiveProviderConfigs,
  recordProviderHealthCheck,
  type EffectiveProviderConfig,
} from "@/modules/generation/providers/config-store";
import { testElevenLabsConnection } from "@/modules/generation/providers/elevenlabs";
import {
  checkElevenLabsKeyCredits,
  listProviderKeys,
  type PublicProviderKey,
} from "@/modules/generation/providers/key-pool";
import { getLlmProviderMode } from "@/modules/generation/providers/llm";
import { detectServerAdcHint, testVertexConnection } from "@/modules/generation/providers/vertex-auth";

export const adminAiProviderParamSchema = z.enum(activeAiProviders);

export type SerializedProviderKey = Omit<
  PublicProviderKey,
  "cooldownUntil" | "lastErrorAt" | "lastUsedAt" | "cachedNextResetAt" | "creditsCheckedAt" | "createdAt" | "updatedAt"
> & {
  cooldownUntil: string | null;
  lastErrorAt: string | null;
  lastUsedAt: string | null;
  cachedNextResetAt: string | null;
  creditsCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export function serializeProviderKey(k: PublicProviderKey): SerializedProviderKey {
  return {
    ...k,
    cooldownUntil: k.cooldownUntil?.toISOString() ?? null,
    lastErrorAt: k.lastErrorAt?.toISOString() ?? null,
    lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
    cachedNextResetAt: k.cachedNextResetAt?.toISOString() ?? null,
    creditsCheckedAt: k.creditsCheckedAt?.toISOString() ?? null,
    createdAt: k.createdAt.toISOString(),
    updatedAt: k.updatedAt.toISOString(),
  };
}

export type SerializedProviderConfig = Omit<
  EffectiveProviderConfig,
  "lastHealthCheckedAt" | "updatedAt"
> & {
  lastHealthCheckedAt: string | null;
  updatedAt: string;
  resolvedBaseUrl: string;
};

export type AdminProviderSnapshot = {
  provider: ActiveAiProvider;
  displayName: string;
  config: SerializedProviderConfig;
  keys: SerializedProviderKey[];
  spend: ProviderSpendSummary;
  models: { total: number; enabled: number };
  hasEnvFallback: boolean;
  adcHint?: { configured: boolean; source: "credentials_file" | "gcp_env" | "none" };
};

export type AdminAiProvidersOverview = {
  generationMode: "off" | "mock" | "live";
  llmMode: "mock" | "live";
  reauth: { verified: boolean; ttlSeconds: number };
  providers: AdminProviderSnapshot[];
};

const PROVIDER_DISPLAY_NAMES: Record<ActiveAiProvider, string> = {
  elevenlabs: "ElevenLabs Creator",
  vertex: "Google Vertex AI",
  alibaba: "Alibaba Cloud Model Studio",
};

function resolvedBaseUrlForConfig(cfg: EffectiveProviderConfig): string {
  if (cfg.provider === "vertex") {
    return buildVertexApiBaseUrl(cfg.endpointConfig.location ?? cfg.region);
  }
  if (cfg.provider === "alibaba") {
    return buildAlibabaApiBaseUrl(cfg.endpointConfig);
  }
  return buildElevenLabsApiBaseUrl(cfg.endpointConfig);
}

export async function getAdminAiProvidersOverview(
  db: Database,
): Promise<AdminAiProvidersOverview> {
  const [configs, allKeys, spendSummary, modelCounts, reauth] = await Promise.all([
    listEffectiveProviderConfigs(db),
    listProviderKeys(db),
    getAllProvidersSpendSummary(db),
    db
      .select({
        provider: generationModelCatalog.provider,
        total: count(),
        enabled: sql<number>`count(*) FILTER (WHERE ${generationModelCatalog.enabled} = true)`.mapWith(Number),
      })
      .from(generationModelCatalog)
      .where(eq(generationModelCatalog.active, true))
      .groupBy(generationModelCatalog.provider),
    isAdminReauthActive().catch(() => ({ verified: false, ttlSeconds: 900 })),
  ]);

  const countByProvider = new Map(modelCounts.map((row) => [row.provider, row]));
  const adcHint = detectServerAdcHint();

  const providers: AdminProviderSnapshot[] = configs.map((cfg) => {
    const providerKeys = allKeys
      .filter((k) => k.provider === cfg.provider)
      .map(serializeProviderKey);
    const counts = countByProvider.get(cfg.provider);
    const hasEnvFallback =
      cfg.provider === "elevenlabs"
        ? Boolean(process.env.ELEVENLABS_API_KEY?.trim())
        : cfg.provider === "alibaba"
          ? Boolean(
              process.env.ALIBABA_MODEL_STUDIO_API_KEY?.trim()
              || process.env.DASHSCOPE_API_KEY?.trim(),
            )
          : adcHint.configured;

    return {
      provider: cfg.provider,
      displayName: PROVIDER_DISPLAY_NAMES[cfg.provider],
      config: {
        ...cfg,
        lastHealthCheckedAt: cfg.lastHealthCheckedAt?.toISOString() ?? null,
        updatedAt: cfg.updatedAt.toISOString(),
        resolvedBaseUrl: resolvedBaseUrlForConfig(cfg),
      },
      keys: providerKeys,
      spend: spendSummary[cfg.provider],
      models: {
        total: Number(counts?.total ?? 0),
        enabled: Number(counts?.enabled ?? 0),
      },
      hasEnvFallback,
      ...(cfg.provider === "vertex" ? { adcHint } : {}),
    };
  });

  return {
    generationMode: getGenerationProviderMode(),
    llmMode: getLlmProviderMode(),
    reauth,
    providers,
  };
}

export async function runAdminProviderConnectionTest(
  db: Database,
  actorId: string,
  provider: ActiveAiProvider,
) {
  if (provider === "elevenlabs") {
    const res = await testElevenLabsConnection(db);
    await recordProviderHealthCheck(db, actorId, "elevenlabs", {
      ok: res.ok,
      status: res.status,
      error: res.error,
    });
    return { provider, ...res };
  }

  if (provider === "vertex") {
    const res = await testVertexConnection(db);
    await recordProviderHealthCheck(db, actorId, "vertex", {
      ok: res.ok,
      status: res.status,
      error: res.error,
    });
    return { provider, ...res };
  }

  const res = await testAlibabaConnection(db);
  await recordProviderHealthCheck(db, actorId, "alibaba", {
    ok: res.ok,
    status: res.status,
    error: res.error,
  });
  return { provider, ...res };
}

export async function runAdminProviderKeyCheck(
  db: Database,
  actorId: string,
  provider: ActiveAiProvider,
  keyId: string,
) {
  if (provider === "elevenlabs") {
    const result = await checkElevenLabsKeyCredits(db, actorId, keyId);
    return {
      ok: result.ok,
      status: result.ok ? "CONNECTED" : result.errorCode ?? "FAILED",
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
      key: serializeProviderKey(result.key),
    };
  }

  const checkRes =
    provider === "vertex"
      ? await testVertexConnection(db, { keyId })
      : await testAlibabaConnection(db, { keyId });

  const now = new Date();
  const sanitizedError = checkRes.error ? sanitizeProviderErrorMessage(checkRes.error) : null;

  const [updated] = await db.transaction(async (tx) => {
    const rows = await tx
      .update(providerApiKeys)
      .set(
        checkRes.ok
          ? {
              creditsCheckedAt: now,
              lastErrorCode: null,
              lastErrorMessage: null,
              consecutiveErrors: 0,
              cooldownUntil: null,
              updatedAt: now,
            }
          : {
              creditsCheckedAt: now,
              lastErrorCode: checkRes.status.slice(0, 64),
              lastErrorMessage: sanitizedError,
              lastErrorAt: now,
              updatedAt: now,
            },
      )
      .where(and(eq(providerApiKeys.id, keyId), eq(providerApiKeys.provider, provider)))
      .returning();

    if (rows[0]) {
      await recordConfigAudit(tx, {
        actorUserId: actorId,
        action: "admin.ai_provider_key.check",
        entityType: "provider_api_key",
        entityId: keyId,
        extra: { provider, ok: checkRes.ok, status: checkRes.status },
      });
    }
    return rows;
  });

  const keys = await listProviderKeys(db, provider);
  const publicKey = keys.find((k) => k.id === keyId) ?? null;

  return {
    ok: checkRes.ok,
    status: checkRes.status,
    errorCode: checkRes.ok ? null : checkRes.status,
    errorMessage: sanitizedError,
    key: publicKey ? serializeProviderKey(publicKey) : null,
    updated: Boolean(updated),
  };
}
