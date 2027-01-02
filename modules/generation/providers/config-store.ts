import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database, Transaction } from "@/db/connect";
import {
  aiProviderConfigs,
  type ProviderBillingMode,
  type ProviderEndpointConfig,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { cachedRead, invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { isElevenLabsWebhookEnabled } from "@/lib/config";
import { sanitizeProviderErrorMessage } from "@/lib/crypto/secrets";
import { recordConfigAudit } from "@/modules/admin/audit-writer";
import { activeAiProviders, type ActiveAiProvider } from "@/modules/generation/model-registry";
import { ProviderApiError } from "./key-pool";

export const VERTEX_ALLOWED_LOCATIONS = [
  "global",
  "us-central1",
  "us-east4",
  "us-west1",
  "asia-southeast1",
  "asia-northeast1",
  "europe-west1",
  "europe-west4",
] as const;

export const VERTEX_ALLOWED_VIDEO_LOCATIONS = [
  "us-central1",
  "us-east4",
  "asia-southeast1",
  "asia-northeast1",
  "europe-west4",
] as const;

export const ALIBABA_ALLOWED_REGIONS = [
  "ap-southeast-1",
  "us-east-1",
  "eu-central-1",
] as const;

export const ELEVENLABS_ALLOWED_RESIDENCIES = ["global", "eu", "in"] as const;

const gcpProjectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/, "Invalid GCP project ID");

const gcsStorageUriSchema = z
  .string()
  .trim()
  .regex(
    /^gs:\/\/[a-z0-9][a-z0-9._-]{1,61}[a-z0-9](\/[a-zA-Z0-9._/-]*)?$/,
    "Invalid GCS storage URI (must start with gs://)",
  );

const alibabaWorkspaceIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]{3,64}$/, "Invalid Alibaba Model Studio workspace ID");

const positiveMicroUsdNullable = z
  .number()
  .int()
  .min(1)
  .max(100_000_000_000)
  .nullable()
  .optional();

export const vertexEndpointConfigInput = z.strictObject({
  authMode: z.enum(["auto", "db_pool", "adc_env"]).optional(),
  projectId: z.union([gcpProjectIdSchema, z.literal("")]).optional(),
  location: z.enum(VERTEX_ALLOWED_LOCATIONS).optional(),
  videoLocation: z.enum(VERTEX_ALLOWED_VIDEO_LOCATIONS).optional(),
  videoStorageUri: z.union([gcsStorageUriSchema, z.literal("")]).optional(),
});

export const alibabaEndpointConfigInput = z.strictObject({
  region: z.enum(ALIBABA_ALLOWED_REGIONS).optional(),
  endpointMode: z.enum(["dashscope_intl", "workspace_maas"]).optional(),
  workspaceId: z.union([alibabaWorkspaceIdSchema, z.literal("")]).optional(),
});

export const elevenlabsEndpointConfigInput = z.strictObject({
  dataResidency: z.enum(ELEVENLABS_ALLOWED_RESIDENCIES).optional(),
  webhookEnabled: z.boolean().optional(),
});

export const NEXABOT_PLAN_MODES = ["auto", "credits", "api_unlimited", "muse_api_unlimited"] as const;

export const nexabotEndpointConfigInput = z.strictObject({
  nexabotPlanMode: z.enum(NEXABOT_PLAN_MODES).optional(),
});

export const updateProviderConfigInput = z.strictObject({
  enabled: z.boolean().optional(),
  endpointConfig: z.record(z.string(), z.unknown()).optional(),
  maxJobMicroUsd: positiveMicroUsdNullable,
  dailyBudgetMicroUsd: positiveMicroUsdNullable,
  monthlyBudgetMicroUsd: positiveMicroUsdNullable,
});

export type EffectiveProviderConfig = {
  provider: ActiveAiProvider;
  enabled: boolean;
  billingMode: ProviderBillingMode;
  region: string;
  endpointConfig: ProviderEndpointConfig;
  maxJobMicroUsd: number | null;
  dailyBudgetMicroUsd: number | null;
  monthlyBudgetMicroUsd: number | null;
  lastHealthStatus: string | null;
  lastHealthCheckedAt: Date | null;
  lastHealthError: string | null;
  updatedAt: Date;
};

function parsePositiveEnvInt(name: string): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  const num = Number(raw);
  return Number.isSafeInteger(num) && num > 0 && num <= 100_000_000_000 ? num : null;
}

const ENV_BUDGET_PREFIX: Readonly<Record<ActiveAiProvider, string>> = {
  elevenlabs: "ELEVENLABS",
  vertex: "VERTEX",
  alibaba: "ALIBABA",
  nexabot: "NEXABOT",
};

export function getEnvBudgetDefaults(provider: ActiveAiProvider): {
  maxJobMicroUsd: number | null;
  dailyBudgetMicroUsd: number | null;
  monthlyBudgetMicroUsd: number | null;
} {
  const prefix = ENV_BUDGET_PREFIX[provider];
  return {
    maxJobMicroUsd: parsePositiveEnvInt(`${prefix}_MAX_JOB_MICRO_USD`),
    dailyBudgetMicroUsd: parsePositiveEnvInt(`${prefix}_DAILY_BUDGET_MICRO_USD`),
    monthlyBudgetMicroUsd: parsePositiveEnvInt(`${prefix}_MONTHLY_BUDGET_MICRO_USD`),
  };
}

export function defaultProviderSeed(provider: ActiveAiProvider): {
  provider: ActiveAiProvider;
  enabled: boolean;
  billingMode: ProviderBillingMode;
  region: string;
  endpointConfig: ProviderEndpointConfig;
} {
  if (provider === "vertex") {
    return {
      provider: "vertex",
      enabled: true,
      billingMode: "postpaid",
      region: "global",
      endpointConfig: {
        authMode: "auto",
        location: "global",
        videoLocation: "us-central1",
      },
    };
  }
  if (provider === "alibaba") {
    return {
      provider: "alibaba",
      enabled: true,
      billingMode: "postpaid",
      region: "ap-southeast-1",
      endpointConfig: {
        region: "ap-southeast-1",
        endpointMode: "dashscope_intl",
      },
    };
  }
  if (provider === "nexabot") {
    return {
      provider: "nexabot",
      enabled: false,
      billingMode: "credit_pool",
      region: "id",
      endpointConfig: {
        nexabotPlanMode: "auto",
      },
    };
  }
  return {
    provider: "elevenlabs",
    enabled: true,
    billingMode: "credit_pool",
    region: "global",
    endpointConfig: {
      dataResidency: "global",
      webhookEnabled: isElevenLabsWebhookEnabled(),
    },
  };
}

function mergeWithEnvDefaults(
  provider: ActiveAiProvider,
  row: typeof aiProviderConfigs.$inferSelect | undefined,
): EffectiveProviderConfig {
  const seed = defaultProviderSeed(provider);
  const envBudgets = getEnvBudgetDefaults(provider);
  const mergedEndpoint: ProviderEndpointConfig = {
    ...seed.endpointConfig,
    ...(row?.endpointConfig ?? {}),
  };

  if (provider === "vertex") {
    if (!mergedEndpoint.location) mergedEndpoint.location = seed.endpointConfig.location ?? "global";
    if (!mergedEndpoint.videoLocation) mergedEndpoint.videoLocation = seed.endpointConfig.videoLocation ?? "us-central1";
    if (!mergedEndpoint.authMode) mergedEndpoint.authMode = "auto";
  } else if (provider === "alibaba") {
    if (!mergedEndpoint.region) mergedEndpoint.region = seed.region;
    if (!mergedEndpoint.endpointMode) {
      mergedEndpoint.endpointMode = mergedEndpoint.workspaceId ? "workspace_maas" : "dashscope_intl";
    }
  } else if (provider === "nexabot") {
    if (!mergedEndpoint.nexabotPlanMode) mergedEndpoint.nexabotPlanMode = "auto";
  } else {
    if (!mergedEndpoint.dataResidency) mergedEndpoint.dataResidency = "global";
    if (mergedEndpoint.webhookEnabled === undefined) {
      mergedEndpoint.webhookEnabled = isElevenLabsWebhookEnabled();
    }
  }

  return {
    provider,
    enabled: row?.enabled ?? seed.enabled,
    billingMode: row?.billingMode ?? seed.billingMode,
    region: row?.region ?? seed.region,
    endpointConfig: mergedEndpoint,
    maxJobMicroUsd: row?.maxJobMicroUsd ?? envBudgets.maxJobMicroUsd,
    dailyBudgetMicroUsd: row?.dailyBudgetMicroUsd ?? envBudgets.dailyBudgetMicroUsd,
    monthlyBudgetMicroUsd: row?.monthlyBudgetMicroUsd ?? envBudgets.monthlyBudgetMicroUsd,
    lastHealthStatus: row?.lastHealthStatus ?? null,
    lastHealthCheckedAt: row?.lastHealthCheckedAt ?? null,
    lastHealthError: row?.lastHealthError ?? null,
    updatedAt: row?.updatedAt ?? new Date(0),
  };
}

type SerializedProviderConfig = Omit<EffectiveProviderConfig, "lastHealthCheckedAt" | "updatedAt"> & {
  lastHealthCheckedAt: string | null;
  updatedAt: string;
};

function serializeProviderConfig(cfg: EffectiveProviderConfig): SerializedProviderConfig {
  return {
    ...cfg,
    lastHealthCheckedAt: cfg.lastHealthCheckedAt ? cfg.lastHealthCheckedAt.toISOString() : null,
    updatedAt: cfg.updatedAt.toISOString(),
  };
}

function hydrateProviderConfig(raw: SerializedProviderConfig): EffectiveProviderConfig {
  return {
    ...raw,
    lastHealthCheckedAt: raw.lastHealthCheckedAt ? new Date(raw.lastHealthCheckedAt) : null,
    updatedAt: new Date(raw.updatedAt),
  };
}

function isTransactionHandle(db: Database | Transaction): boolean {
  return typeof (db as unknown as { rollback?: unknown }).rollback === "function";
}

/**
 * Bypasses L1/Redis caches to read the authoritative `enabled` bit directly from PostgreSQL.
 * Used by background workers right before upstream provider dispatch so an Admin kill-switch
 * takes effect immediately across separate web and worker processes even without Redis.
 */
export async function getFreshProviderEnabled(
  db: Database | Transaction,
  provider: ActiveAiProvider,
): Promise<boolean> {
  const [row] = await db
    .select({ enabled: aiProviderConfigs.enabled })
    .from(aiProviderConfigs)
    .where(eq(aiProviderConfigs.provider, provider))
    .limit(1);
  return row?.enabled ?? defaultProviderSeed(provider).enabled;
}

export async function getEffectiveProviderConfig(
  db: Database | Transaction,
  provider: ActiveAiProvider,
): Promise<EffectiveProviderConfig> {
  // Never capture a scoped Drizzle Transaction handle inside SWR background refresh or singleflight.
  if (isTransactionHandle(db)) {
    const [row] = await db
      .select()
      .from(aiProviderConfigs)
      .where(eq(aiProviderConfigs.provider, provider))
      .limit(1);
    return mergeWithEnvDefaults(provider, row);
  }
  const cached = await cachedRead({
    namespace: "ai-provider-cfg",
    key: provider,
    tags: [CacheTag.aiProviders, CacheTag.aiProvider(provider)],
    ttlSeconds: 300,
    staleSeconds: 120,
    l1TtlSeconds: 10,
    loader: async () => {
      const [row] = await db
        .select()
        .from(aiProviderConfigs)
        .where(eq(aiProviderConfigs.provider, provider))
        .limit(1);
      return serializeProviderConfig(mergeWithEnvDefaults(provider, row));
    },
  });
  return hydrateProviderConfig(cached);
}

export async function listEffectiveProviderConfigs(
  db: Database | Transaction,
): Promise<EffectiveProviderConfig[]> {
  if (isTransactionHandle(db)) {
    const rows = await db
      .select()
      .from(aiProviderConfigs)
      .orderBy(asc(aiProviderConfigs.provider));
    const byProvider = new Map(rows.map((r) => [r.provider, r]));
    return activeAiProviders.map((provider) =>
      mergeWithEnvDefaults(provider, byProvider.get(provider)),
    );
  }
  const cached = await cachedRead({
    namespace: "ai-provider-cfg",
    key: "all",
    tags: [CacheTag.aiProviders],
    ttlSeconds: 300,
    staleSeconds: 120,
    l1TtlSeconds: 10,
    loader: async () => {
      const rows = await db
        .select()
        .from(aiProviderConfigs)
        .orderBy(asc(aiProviderConfigs.provider));
      const byProvider = new Map(rows.map((r) => [r.provider, r]));
      return activeAiProviders.map((provider) =>
        serializeProviderConfig(mergeWithEnvDefaults(provider, byProvider.get(provider))),
      );
    },
  });
  return cached.map(hydrateProviderConfig);
}

export function validateProviderEndpointPatch(
  provider: ActiveAiProvider,
  existing: ProviderEndpointConfig,
  rawPatch: Record<string, unknown>,
): { endpointConfig: ProviderEndpointConfig; region: string } {
  if (provider === "vertex") {
    const parsed = vertexEndpointConfigInput.parse(rawPatch);
    const next: ProviderEndpointConfig = { ...existing };
    if (parsed.authMode !== undefined) next.authMode = parsed.authMode;
    if (parsed.location !== undefined) next.location = parsed.location;
    if (parsed.videoLocation !== undefined) next.videoLocation = parsed.videoLocation;
    if (parsed.projectId !== undefined) {
      if (parsed.projectId === "") delete next.projectId;
      else next.projectId = parsed.projectId;
    }
    if (parsed.videoStorageUri !== undefined) {
      if (parsed.videoStorageUri === "") delete next.videoStorageUri;
      else next.videoStorageUri = parsed.videoStorageUri;
    }
    return { endpointConfig: next, region: next.location ?? "global" };
  }

  if (provider === "alibaba") {
    const parsed = alibabaEndpointConfigInput.parse(rawPatch);
    const next: ProviderEndpointConfig = { ...existing };
    if (parsed.region !== undefined) next.region = parsed.region;
    if (parsed.workspaceId !== undefined) {
      if (parsed.workspaceId === "") delete next.workspaceId;
      else next.workspaceId = parsed.workspaceId;
    }
    if (next.region === "eu-central-1") {
      if (!next.workspaceId) {
        throw new ApiError(400, "WORKSPACE_ID_REQUIRED", "errors.validation");
      }
      next.endpointMode = "workspace_maas";
    } else if (parsed.endpointMode !== undefined) {
      if (parsed.endpointMode === "workspace_maas" && !next.workspaceId) {
        throw new ApiError(400, "WORKSPACE_ID_REQUIRED", "errors.validation");
      }
      next.endpointMode = parsed.endpointMode;
    } else if (!next.workspaceId) {
      next.endpointMode = "dashscope_intl";
    }
    return { endpointConfig: next, region: next.region ?? "ap-southeast-1" };
  }

  if (provider === "nexabot") {
    const parsed = nexabotEndpointConfigInput.parse(rawPatch);
    const next: ProviderEndpointConfig = { ...existing };
    if (parsed.nexabotPlanMode !== undefined) next.nexabotPlanMode = parsed.nexabotPlanMode;
    return { endpointConfig: next, region: "id" };
  }

  const parsed = elevenlabsEndpointConfigInput.parse(rawPatch);
  const next: ProviderEndpointConfig = { ...existing };
  if (parsed.dataResidency !== undefined) next.dataResidency = parsed.dataResidency;
  if (parsed.webhookEnabled !== undefined) next.webhookEnabled = parsed.webhookEnabled;
  return { endpointConfig: next, region: next.dataResidency ?? "global" };
}

export async function updateProviderConfig(
  db: Database,
  actorUserId: string,
  provider: ActiveAiProvider,
  rawInput: unknown,
): Promise<EffectiveProviderConfig> {
  const input = updateProviderConfigInput.parse(rawInput);
  const now = new Date();
  const seed = defaultProviderSeed(provider);

  const saved = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(aiProviderConfigs)
      .where(eq(aiProviderConfigs.provider, provider))
      .for("update");

    const before = mergeWithEnvDefaults(provider, existing);
    const endpointUpdate = input.endpointConfig
      ? validateProviderEndpointPatch(provider, existing?.endpointConfig ?? seed.endpointConfig, input.endpointConfig)
      : { endpointConfig: existing?.endpointConfig ?? seed.endpointConfig, region: existing?.region ?? seed.region };

    const nextEnabled = input.enabled ?? existing?.enabled ?? seed.enabled;
    const nextMaxJob = input.maxJobMicroUsd !== undefined ? input.maxJobMicroUsd : (existing?.maxJobMicroUsd ?? null);
    const nextDaily = input.dailyBudgetMicroUsd !== undefined ? input.dailyBudgetMicroUsd : (existing?.dailyBudgetMicroUsd ?? null);
    const nextMonthly = input.monthlyBudgetMicroUsd !== undefined ? input.monthlyBudgetMicroUsd : (existing?.monthlyBudgetMicroUsd ?? null);

    if (nextDaily !== null && nextMonthly !== null && nextDaily > nextMonthly) {
      throw new ApiError(400, "INVALID_BUDGET_RANGE", "errors.validation");
    }
    if (nextMaxJob !== null && nextDaily !== null && nextMaxJob > nextDaily) {
      throw new ApiError(400, "INVALID_BUDGET_RANGE", "errors.validation");
    }

    const [row] = await tx
      .insert(aiProviderConfigs)
      .values({
        provider,
        enabled: nextEnabled,
        billingMode: existing?.billingMode ?? seed.billingMode,
        region: endpointUpdate.region,
        endpointConfig: endpointUpdate.endpointConfig,
        maxJobMicroUsd: nextMaxJob,
        dailyBudgetMicroUsd: nextDaily,
        monthlyBudgetMicroUsd: nextMonthly,
        updatedBy: actorUserId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: aiProviderConfigs.provider,
        set: {
          enabled: nextEnabled,
          region: endpointUpdate.region,
          endpointConfig: endpointUpdate.endpointConfig,
          maxJobMicroUsd: nextMaxJob,
          dailyBudgetMicroUsd: nextDaily,
          monthlyBudgetMicroUsd: nextMonthly,
          updatedBy: actorUserId,
          updatedAt: now,
        },
      })
      .returning();

    const after = mergeWithEnvDefaults(provider, row);

    await recordConfigAudit(tx, {
      actorUserId,
      action: "admin.ai_provider.update",
      entityType: "ai_provider_config",
      entityId: providerAuditEntityId(provider),
      before: {
        enabled: before.enabled,
        region: before.region,
        endpointConfig: before.endpointConfig,
        maxJobMicroUsd: before.maxJobMicroUsd,
        dailyBudgetMicroUsd: before.dailyBudgetMicroUsd,
        monthlyBudgetMicroUsd: before.monthlyBudgetMicroUsd,
      },
      after: {
        enabled: after.enabled,
        region: after.region,
        endpointConfig: after.endpointConfig,
        maxJobMicroUsd: after.maxJobMicroUsd,
        dailyBudgetMicroUsd: after.dailyBudgetMicroUsd,
        monthlyBudgetMicroUsd: after.monthlyBudgetMicroUsd,
      },
      summary: `Updated AI provider config for ${provider}`,
    });

    return after;
  });

  await invalidateCacheTags([
    CacheTag.aiProviders,
    CacheTag.aiProvider(provider),
    CacheTag.aiModels,
    CacheTag.supportSettings,
  ]);
  return saved;
}

export async function recordProviderHealthCheck(
  db: Database,
  actorUserId: string | null,
  provider: ActiveAiProvider,
  result: { ok: boolean; status: string; error?: string | null },
): Promise<void> {
  const now = new Date();
  const seed = defaultProviderSeed(provider);
  const sanitizedError = result.error ? sanitizeProviderErrorMessage(result.error) : null;

  await db.transaction(async (tx) => {
    await tx
      .insert(aiProviderConfigs)
      .values({
        provider,
        enabled: seed.enabled,
        billingMode: seed.billingMode,
        region: seed.region,
        endpointConfig: seed.endpointConfig,
        lastHealthStatus: result.status.slice(0, 24),
        lastHealthCheckedAt: now,
        lastHealthError: sanitizedError,
        updatedBy: actorUserId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: aiProviderConfigs.provider,
        set: {
          lastHealthStatus: result.status.slice(0, 24),
          lastHealthCheckedAt: now,
          lastHealthError: sanitizedError,
          updatedAt: now,
        },
      });

    if (actorUserId) {
      await recordConfigAudit(tx, {
        actorUserId,
        action: "admin.ai_provider.test_connection",
        entityType: "ai_provider_config",
        entityId: providerAuditEntityId(provider),
        extra: { provider, ok: result.ok, status: result.status },
      });
    }
  });
  await invalidateCacheTags([CacheTag.aiProviders, CacheTag.aiProvider(provider)]);
}

/** Deterministic UUID per provider for audit_logs.entity_id (uuid NOT NULL). */
export function providerAuditEntityId(provider: ActiveAiProvider): string {
  if (provider === "elevenlabs") return "00000000-0000-4000-8000-00000000a101";
  if (provider === "vertex") return "00000000-0000-4000-8000-00000000a102";
  if (provider === "alibaba") return "00000000-0000-4000-8000-00000000a103";
  return "00000000-0000-4000-8000-00000000a104";
}

// ── Anti-SSRF Official Base URL Builders (Never accept arbitrary raw URLs from Admin) ──

export function buildVertexApiBaseUrl(location: string): string {
  const safe = (VERTEX_ALLOWED_LOCATIONS as readonly string[]).includes(location) ? location : "global";
  return safe === "global"
    ? "https://aiplatform.googleapis.com"
    : `https://${safe}-aiplatform.googleapis.com`;
}

export function buildAlibabaApiBaseUrl(config: ProviderEndpointConfig): string {
  const region = config.region && (ALIBABA_ALLOWED_REGIONS as readonly string[]).includes(config.region)
    ? config.region
    : "ap-southeast-1";
  if (
    config.endpointMode === "workspace_maas"
    && config.workspaceId
    && alibabaWorkspaceIdSchema.safeParse(config.workspaceId).success
  ) {
    return `https://${config.workspaceId}.${region}.maas.aliyuncs.com`;
  }
  if (region === "eu-central-1") {
    throw new ProviderApiError({
      provider: "alibaba",
      message: "Alibaba eu-central-1 requires a valid Workspace ID (workspace_maas).",
      status: 503,
      code: "WORKSPACE_ID_REQUIRED",
      category: "MODEL_PERMISSION",
      shouldFailover: false,
    });
  }
  if (region === "us-east-1") return "https://dashscope-us.aliyuncs.com";
  return "https://dashscope-intl.aliyuncs.com";
}

export function buildElevenLabsApiBaseUrl(config: ProviderEndpointConfig): string {
  const envOverride = process.env.ELEVENLABS_BASE_URL?.trim();
  if (envOverride && process.env.NODE_ENV !== "production") {
    return envOverride.replace(/\/+$/, "");
  }
  if (config.dataResidency === "eu") return "https://api.eu.residency.elevenlabs.io";
  if (config.dataResidency === "in") return "https://api.in.residency.elevenlabs.io";
  return "https://api.elevenlabs.io";
}

export function buildNexabotApiBaseUrl(): string {
  const envOverride = process.env.NEXABOT_BASE_URL?.trim();
  if (envOverride && process.env.NODE_ENV !== "production") {
    return envOverride.replace(/\/+$/, "");
  }
  return "https://nexabot.id";
}
