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
import {
  activeAiProviders,
  PROVIDER_DISPLAY_NAMES,
  type ActiveAiProvider,
} from "@/modules/generation/model-registry";
import { testAlibabaConnection } from "@/modules/generation/providers/alibaba";
import {
  buildAlibabaApiBaseUrl,
  buildElevenLabsApiBaseUrl,
  buildNexabotApiBaseUrl,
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
import { checkNexabotKeyCredits, testNexabotConnection } from "@/modules/generation/providers/nexabot";
import { recordAiProviderLog } from "@/modules/generation/providers/usage-logger";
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
  models: {
    total: number;
    enabled: number;
    configuredEnabled: number;
    byKind: { image: number; video: number; llm: number; audio: number };
  };
  hasEnvFallback: boolean;
  adcHint?: { configured: boolean; source: "credentials_file" | "gcp_env" | "none" };
};

export type AdminAiProvidersOverview = {
  generationMode: "off" | "mock" | "live";
  llmMode: "mock" | "live";
  reauth: { verified: boolean; ttlSeconds: number };
  providers: AdminProviderSnapshot[];
};

function resolvedBaseUrlForConfig(cfg: EffectiveProviderConfig): string {
  if (cfg.provider === "vertex") {
    return buildVertexApiBaseUrl(cfg.endpointConfig.location ?? cfg.region);
  }
  if (cfg.provider === "alibaba") {
    return buildAlibabaApiBaseUrl(cfg.endpointConfig);
  }
  if (cfg.provider === "nexabot") {
    return buildNexabotApiBaseUrl();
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
        kind: generationModelCatalog.kind,
        total: count(),
        enabled: sql<number>`count(*) FILTER (WHERE ${generationModelCatalog.enabled} = true)`.mapWith(Number),
      })
      .from(generationModelCatalog)
      .where(eq(generationModelCatalog.active, true))
      .groupBy(generationModelCatalog.provider, generationModelCatalog.kind),
    isAdminReauthActive().catch(() => ({ verified: false, ttlSeconds: 900 })),
  ]);

  const countsByProvider = new Map<
    string,
    { total: number; configuredEnabled: number; byKind: { image: number; video: number; llm: number; audio: number } }
  >();
  for (const row of modelCounts) {
    const entry = countsByProvider.get(row.provider) ?? {
      total: 0,
      configuredEnabled: 0,
      byKind: { image: 0, video: 0, llm: 0, audio: 0 },
    };
    const rowTotal = Number(row.total ?? 0);
    const rowEnabled = Number(row.enabled ?? 0);
    entry.total += rowTotal;
    entry.configuredEnabled += rowEnabled;
    if (row.kind === "image" || row.kind === "video" || row.kind === "llm" || row.kind === "audio") {
      entry.byKind[row.kind] += rowEnabled;
    }
    countsByProvider.set(row.provider, entry);
  }
  const adcHint = detectServerAdcHint();

  const providers: AdminProviderSnapshot[] = configs.map((cfg) => {
    const providerKeys = allKeys
      .filter((k) => k.provider === cfg.provider)
      .map(serializeProviderKey);
    const counts = countsByProvider.get(cfg.provider) ?? {
      total: 0,
      configuredEnabled: 0,
      byKind: { image: 0, video: 0, llm: 0, audio: 0 },
    };
    const hasEnvFallback = cfg.provider === "vertex" ? adcHint.configured : false;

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
        total: counts.total,
        enabled: cfg.enabled ? counts.configuredEnabled : 0,
        configuredEnabled: counts.configuredEnabled,
        byKind: counts.byKind,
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

function parseHttpStatusFromCode(status: string): number | null {
  const match = /HTTP_(\d{3})/i.exec(status);
  if (!match) return null;
  const code = Number.parseInt(match[1]!, 10);
  return Number.isInteger(code) ? code : null;
}

export async function runAdminProviderConnectionTest(
  db: Database,
  actorId: string,
  provider: ActiveAiProvider,
) {
  const startedAt = new Date();
  if (provider === "elevenlabs") {
    const res = await testElevenLabsConnection(db);
    await recordProviderHealthCheck(db, actorId, "elevenlabs", {
      ok: res.ok,
      status: res.status,
      error: res.error,
    });
    await recordAiProviderLog(db, {
      provider: "elevenlabs",
      providerMode: "live",
      category: "health_check",
      operation: "connection_test",
      feature: "admin_health_check",
      endpoint: "elevenlabs/v1/user/subscription",
      status: res.ok ? "SUCCESS" : "ERROR",
      httpStatus: res.ok ? 200 : parseHttpStatusFromCode(res.status),
      startedAt,
      ownerUserId: actorId,
      errorCode: res.ok ? null : res.status,
      errorCategory: res.ok ? null : "HEALTH_CHECK_FAILED",
      errorMessage: res.error,
      metadata: {
        outputKind: "health",
        processSource: "web",
        ...(res.tier ? { tier: res.tier } : {}),
        ...(typeof res.remainingCredits === "number" ? { remainingCredits: res.remainingCredits } : {}),
      },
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
    await recordAiProviderLog(db, {
      provider: "vertex",
      providerMode: "live",
      category: "health_check",
      operation: "connection_test",
      feature: "admin_health_check",
      endpoint: "vertex/v1/models",
      status: res.ok ? "SUCCESS" : "ERROR",
      httpStatus: res.ok ? 200 : parseHttpStatusFromCode(res.status),
      startedAt,
      ownerUserId: actorId,
      errorCode: res.ok ? null : res.status,
      errorCategory: res.ok ? null : "HEALTH_CHECK_FAILED",
      errorMessage: res.error,
      metadata: {
        outputKind: "health",
        region: res.location,
        authSource: res.authSource,
        processSource: "web",
      },
    });
    return { provider, ...res };
  }

  if (provider === "nexabot") {
    const res = await testNexabotConnection(db);
    await recordProviderHealthCheck(db, actorId, "nexabot", {
      ok: res.ok,
      status: res.status,
      error: res.error,
    });
    await recordAiProviderLog(db, {
      provider: "nexabot",
      providerMode: "live",
      category: "health_check",
      operation: "connection_test",
      feature: "admin_health_check",
      endpoint: "nexabot/api/v1/api/credit",
      status: res.ok ? "SUCCESS" : "ERROR",
      httpStatus: res.ok ? 200 : parseHttpStatusFromCode(res.status),
      startedAt,
      ownerUserId: actorId,
      errorCode: res.ok ? null : res.status,
      errorCategory: res.ok ? null : "HEALTH_CHECK_FAILED",
      errorMessage: res.error,
      metadata: {
        outputKind: "health",
        baseUrl: res.baseUrl,
        processSource: "web",
        ...(res.creditSummary?.tierLabel ? { tier: res.creditSummary.tierLabel } : {}),
        ...(typeof res.creditSummary?.remainingScaled === "number"
          ? { remainingCredits: res.creditSummary.remainingScaled }
          : {}),
      },
    });
    return { provider, ok: res.ok, status: res.status, error: res.error, baseUrl: res.baseUrl };
  }

  const res = await testAlibabaConnection(db);
  await recordProviderHealthCheck(db, actorId, "alibaba", {
    ok: res.ok,
    status: res.status,
    error: res.error,
  });
  await recordAiProviderLog(db, {
    provider: "alibaba",
    providerMode: "live",
    category: "health_check",
    operation: "connection_test",
    feature: "admin_health_check",
    endpoint: "alibaba/compatible-mode/v1/models",
    status: res.ok ? "SUCCESS" : "ERROR",
    httpStatus: res.ok ? 200 : parseHttpStatusFromCode(res.status),
    startedAt,
    ownerUserId: actorId,
    errorCode: res.ok ? null : res.status,
    errorCategory: res.ok ? null : "HEALTH_CHECK_FAILED",
    errorMessage: res.error,
    metadata: {
      outputKind: "health",
      region: res.region,
      baseUrl: res.baseUrl,
      processSource: "web",
    },
  });
  return { provider, ...res };
}

export async function runAdminProviderKeyCheck(
  db: Database,
  actorId: string,
  provider: ActiveAiProvider,
  keyId: string,
) {
  const startedAt = new Date();
  if (provider === "elevenlabs") {
    const result = await checkElevenLabsKeyCredits(db, actorId, keyId);
    await recordAiProviderLog(db, {
      provider: "elevenlabs",
      providerMode: "live",
      category: "health_check",
      operation: "credit_check",
      feature: "admin_key_check",
      endpoint: "elevenlabs/v1/user/subscription",
      status: result.ok ? "SUCCESS" : "ERROR",
      httpStatus: result.ok ? 200 : parseHttpStatusFromCode(result.errorCode ?? ""),
      startedAt,
      providerKeyId: keyId,
      keyLabelSnapshot: result.key.label,
      keyPrefixSnapshot: result.key.keyPrefix,
      ownerUserId: actorId,
      errorCode: result.ok ? null : (result.errorCode ?? "FAILED"),
      errorCategory: result.ok ? null : "HEALTH_CHECK_FAILED",
      errorMessage: result.errorMessage,
      metadata: {
        outputKind: "health",
        authSource: "db_pool",
        processSource: "web",
        ...(result.key.cachedTier ? { tier: result.key.cachedTier } : {}),
        ...(typeof result.key.cachedRemainingCredits === "number"
          ? { remainingCredits: result.key.cachedRemainingCredits }
          : {}),
      },
    });
    return {
      ok: result.ok,
      status: result.ok ? "CONNECTED" : result.errorCode ?? "FAILED",
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
      key: serializeProviderKey(result.key),
    };
  }

  if (provider === "nexabot") {
    const result = await checkNexabotKeyCredits(db, actorId, keyId);
    await recordAiProviderLog(db, {
      provider: "nexabot",
      providerMode: "live",
      category: "health_check",
      operation: "credit_check",
      feature: "admin_key_check",
      endpoint: "nexabot/api/v1/api/credit",
      status: result.ok ? "SUCCESS" : "ERROR",
      httpStatus: result.ok ? 200 : parseHttpStatusFromCode(result.status),
      startedAt,
      providerKeyId: keyId,
      keyLabelSnapshot: result.key.label,
      keyPrefixSnapshot: result.key.keyPrefix,
      ownerUserId: actorId,
      errorCode: result.ok ? null : (result.errorCode ?? result.status),
      errorCategory: result.ok ? null : "HEALTH_CHECK_FAILED",
      errorMessage: result.errorMessage,
      metadata: {
        outputKind: "health",
        authSource: "db_pool",
        processSource: "web",
        ...(result.key.cachedTier ? { tier: result.key.cachedTier } : {}),
        ...(typeof result.key.cachedRemainingCredits === "number"
          ? { remainingCredits: result.key.cachedRemainingCredits }
          : {}),
      },
    });
    return {
      ok: result.ok,
      status: result.status,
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
              lastErrorCode: checkRes.status.slice(0, 48),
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

  await recordAiProviderLog(db, {
    provider,
    providerMode: "live",
    category: "health_check",
    operation: "credit_check",
    feature: "admin_key_check",
    endpoint: provider === "vertex" ? "vertex/v1/models" : "alibaba/compatible-mode/v1/models",
    status: checkRes.ok ? "SUCCESS" : "ERROR",
    httpStatus: checkRes.ok ? 200 : parseHttpStatusFromCode(checkRes.status),
    startedAt,
    providerKeyId: keyId,
    keyLabelSnapshot: publicKey?.label ?? null,
    keyPrefixSnapshot: publicKey?.keyPrefix ?? null,
    ownerUserId: actorId,
    errorCode: checkRes.ok ? null : checkRes.status,
    errorCategory: checkRes.ok ? null : "HEALTH_CHECK_FAILED",
    errorMessage: sanitizedError,
    metadata: {
      outputKind: "health",
      authSource: "db_pool",
      processSource: "web",
      ...("location" in checkRes ? { region: checkRes.location } : { region: checkRes.region }),
    },
  });

  return {
    ok: checkRes.ok,
    status: checkRes.status,
    errorCode: checkRes.ok ? null : checkRes.status,
    errorMessage: sanitizedError,
    key: publicKey ? serializeProviderKey(publicKey) : null,
    updated: Boolean(updated),
  };
}
