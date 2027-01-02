import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database, Transaction } from "@/db/connect";
import {
  providerApiKeys,
  type ProviderCredentialMetadata,
  type ProviderCredentialType,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import {
  decryptSecret,
  encryptSecret,
  maskEmailIdentifier,
  maskSecretKey,
  maskVertexCredentialPrefix,
  sanitizeProviderErrorMessage,
  SecretConfigError,
} from "@/lib/crypto/secrets";
import { createLogger } from "@/lib/logger";
import { recordConfigAudit } from "@/modules/admin/audit-writer";
import type { ActiveAiProvider } from "@/modules/generation/model-registry";
import { buildElevenLabsApiBaseUrl, getEffectiveProviderConfig } from "./config-store";
import { attachExecutionTelemetry } from "./usage-logger";

const log = createLogger("provider-key-pool");
const MAX_JSON_CREDENTIAL_BYTES = 65_536;
const AUTO_DISABLE_AUTH_ERROR_THRESHOLD = 5;
const COOLDOWN_AUTH_MS = 30 * 60_000;
const COOLDOWN_QUOTA_MS = 15 * 60_000;
const COOLDOWN_RATE_LIMIT_MS = 60_000;
const MAX_OUTAGE_ATTEMPTS = 2;

export type ProviderErrorCategory =
  | "AUTH_INVALID"
  | "QUOTA_OR_BILLING"
  | "RATE_LIMIT"
  | "MODEL_PERMISSION"
  | "PROVIDER_OUTAGE"
  | "BAD_REQUEST";

export class ProviderApiError extends Error {
  readonly provider: ActiveAiProvider;
  readonly status: number;
  readonly code: string;
  readonly category: ProviderErrorCategory;
  readonly shouldFailover: boolean;

  constructor(input: {
    provider: ActiveAiProvider;
    message: string;
    status: number;
    code: string;
    category: ProviderErrorCategory;
    shouldFailover: boolean;
  }) {
    super(sanitizeProviderErrorMessage(input.message));
    this.name = "ProviderApiError";
    this.provider = input.provider;
    this.status = input.status;
    this.code = input.code;
    this.category = input.category;
    this.shouldFailover = input.shouldFailover;
  }
}

export function classifyProviderHttpError(
  provider: ActiveAiProvider,
  status: number,
  bodyText = "",
): { category: ProviderErrorCategory; shouldFailover: boolean; code: string } {
  const lower = bodyText.toLowerCase();

  // Model/tier permission errors must NOT mark a healthy account key as broken.
  if (
    status === 403
    && (
      lower.includes("paid_plan_required")
      || lower.includes("model_not_found")
      || lower.includes("model_access_denied")
      || lower.includes("accessnotconfigured")
      || (lower.includes("permission_denied") || lower.includes("permission denied")) && lower.includes("model")
      || lower.includes("not allowed to access model")
    )
  ) {
    return {
      category: "MODEL_PERMISSION",
      shouldFailover: false,
      code: `${provider.toUpperCase()}_MODEL_PERMISSION`,
    };
  }

  if (
    status === 401
    || lower.includes("invalid_api_key")
    || lower.includes("invalidapikey")
    || lower.includes("unauthenticated")
    || lower.includes("invalid_grant")
  ) {
    return {
      category: "AUTH_INVALID",
      shouldFailover: true,
      code: `${provider.toUpperCase()}_AUTH_INVALID`,
    };
  }

  if (
    status === 402
    || lower.includes("quota_exceeded")
    || lower.includes("insufficient_quota")
    || lower.includes("arrearage")
    || lower.includes("insufficient balance")
    || lower.includes("billing_disabled")
    || lower.includes("account_suspended")
    || lower.includes("detected_unusual_activity")
  ) {
    return {
      category: "QUOTA_OR_BILLING",
      shouldFailover: true,
      code: `${provider.toUpperCase()}_QUOTA_OR_BILLING`,
    };
  }

  if (
    status === 429
    || lower.includes("too_many_concurrent_requests")
    || lower.includes("rate_limit")
    || lower.includes("throttling")
    || lower.includes("resource_exhausted")
  ) {
    return {
      category: "RATE_LIMIT",
      shouldFailover: true,
      code: `${provider.toUpperCase()}_RATE_LIMIT`,
    };
  }

  if (status === 403) {
    return {
      category: "AUTH_INVALID",
      shouldFailover: true,
      code: `${provider.toUpperCase()}_FORBIDDEN`,
    };
  }

  if (status >= 500) {
    return {
      category: "PROVIDER_OUTAGE",
      shouldFailover: true,
      code: `${provider.toUpperCase()}_HTTP_${status}`,
    };
  }

  return {
    category: "BAD_REQUEST",
    shouldFailover: false,
    code: `${provider.toUpperCase()}_HTTP_${status}`,
  };
}

/** Backwards-compatible helper used by unit tests and ElevenLabs adapter. */
export function isElevenLabsFailoverStatus(status: number, bodyText = ""): boolean {
  const lower = bodyText.toLowerCase();
  if (lower.includes("paid_plan_required")) return true;
  return classifyProviderHttpError("elevenlabs", status, bodyText).shouldFailover;
}

function keyPurpose(provider: ActiveAiProvider): string {
  return `provider-credential-${provider}-v1`;
}

async function acquirePoolLock(tx: Transaction, provider: ActiveAiProvider): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`provider-key-pool:${provider}`}, 418923))`,
  );
}

const gcpServiceAccountJsonSchema = z.object({
  type: z.literal("service_account"),
  project_id: z.string().trim().min(4).max(64),
  private_key_id: z.string().trim().min(4).max(128).optional(),
  private_key: z.string().includes("-----BEGIN").includes("PRIVATE KEY-----"),
  client_email: z.string().trim().email(),
  token_uri: z.string().trim().url().optional(),
}).passthrough();

const gcpWifJsonSchema = z.object({
  type: z.literal("external_account"),
  audience: z.string().trim().min(10).max(512),
  subject_token_type: z.string().trim().min(5).max(256),
  token_url: z.string().trim().url(),
  credential_source: z.record(z.string(), z.unknown()),
  service_account_impersonation_url: z.string().trim().url().optional(),
  quota_project_id: z.string().trim().min(4).max(64).optional(),
}).passthrough();

export type ValidatedVertexCredential =
  | {
      credentialType: "gcp_service_account_json";
      normalizedJson: string;
      keyPrefix: string;
      metadata: ProviderCredentialMetadata;
    }
  | {
      credentialType: "gcp_wif_json";
      normalizedJson: string;
      keyPrefix: string;
      metadata: ProviderCredentialMetadata;
    };

export function validateVertexCredentialJson(rawText: string): ValidatedVertexCredential {
  const trimmed = rawText.trim();
  if (trimmed.length === 0 || Buffer.byteLength(trimmed, "utf8") > MAX_JSON_CREDENTIAL_BYTES) {
    throw new ApiError(400, "INVALID_VERTEX_CREDENTIAL_JSON", "errors.validation");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new ApiError(400, "INVALID_VERTEX_CREDENTIAL_JSON", "errors.validation");
  }

  const sa = gcpServiceAccountJsonSchema.safeParse(parsed);
  if (sa.success) {
    const data = sa.data;
    return {
      credentialType: "gcp_service_account_json",
      normalizedJson: JSON.stringify(data),
      keyPrefix: maskVertexCredentialPrefix({
        authType: "service_account",
        clientEmail: data.client_email,
        projectId: data.project_id,
      }),
      metadata: {
        authType: "service_account",
        projectId: data.project_id,
        clientEmailMasked: maskEmailIdentifier(data.client_email),
        privateKeyIdPrefix: data.private_key_id ? data.private_key_id.slice(0, 8) : undefined,
      },
    };
  }

  const wif = gcpWifJsonSchema.safeParse(parsed);
  if (wif.success) {
    const data = wif.data;
    return {
      credentialType: "gcp_wif_json",
      normalizedJson: JSON.stringify(data),
      keyPrefix: maskVertexCredentialPrefix({
        authType: "external_account",
        audience: data.audience,
        projectId: data.quota_project_id,
      }),
      metadata: {
        authType: "external_account",
        projectId: data.quota_project_id,
      },
    };
  }

  throw new ApiError(400, "INVALID_VERTEX_CREDENTIAL_JSON", "errors.validation");
}

export type PublicProviderKey = {
  id: string;
  provider: ActiveAiProvider;
  credentialType: ProviderCredentialType;
  label: string;
  keyPrefix: string;
  credentialMetadata: ProviderCredentialMetadata;
  priority: number;
  enabled: boolean;
  isActivePointer: boolean;
  cooldownUntil: Date | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastErrorAt: Date | null;
  consecutiveErrors: number;
  lastUsedAt: Date | null;
  cachedRemainingCredits: number | null;
  cachedCreditLimit: number | null;
  cachedCharacterCount: number | null;
  cachedTier: string | null;
  cachedNextResetAt: Date | null;
  creditsCheckedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

function toPublicKey(row: typeof providerApiKeys.$inferSelect): PublicProviderKey {
  return {
    id: row.id,
    provider: row.provider,
    credentialType: row.credentialType,
    label: row.label,
    keyPrefix: row.keyPrefix,
    credentialMetadata: row.credentialMetadata ?? {},
    priority: row.priority,
    enabled: row.enabled,
    isActivePointer: row.isActivePointer,
    cooldownUntil: row.cooldownUntil,
    lastErrorCode: row.lastErrorCode,
    lastErrorMessage: row.lastErrorMessage ? sanitizeProviderErrorMessage(row.lastErrorMessage) : null,
    lastErrorAt: row.lastErrorAt,
    consecutiveErrors: row.consecutiveErrors,
    lastUsedAt: row.lastUsedAt,
    cachedRemainingCredits: row.cachedRemainingCredits,
    cachedCreditLimit: row.cachedCreditLimit,
    cachedCharacterCount: row.cachedCharacterCount,
    cachedTier: row.cachedTier,
    cachedNextResetAt: row.cachedNextResetAt,
    creditsCheckedAt: row.creditsCheckedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listProviderKeys(
  db: Database,
  provider?: ActiveAiProvider,
): Promise<PublicProviderKey[]> {
  const query = db.select().from(providerApiKeys);
  const rows = provider
    ? await query
        .where(eq(providerApiKeys.provider, provider))
        .orderBy(desc(providerApiKeys.isActivePointer), asc(providerApiKeys.priority), asc(providerApiKeys.createdAt))
    : await query.orderBy(
        asc(providerApiKeys.provider),
        desc(providerApiKeys.isActivePointer),
        asc(providerApiKeys.priority),
        asc(providerApiKeys.createdAt),
      );
  return rows.map(toPublicKey);
}

export async function addProviderKey(
  db: Database,
  actorId: string,
  provider: ActiveAiProvider,
  input: {
    label: string;
    secret: string;
    priority?: number;
    enabled?: boolean;
    makeActive?: boolean;
    region?: string;
  },
): Promise<PublicProviderKey> {
  const label = input.label.trim().slice(0, 80);
  if (label.length < 2) {
    throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  }

  let credentialType: ProviderCredentialType = "api_key";
  let keyPrefix: string;
  let plaintext: string;
  let metadata: ProviderCredentialMetadata = {};

  if (provider === "vertex") {
    const validated = validateVertexCredentialJson(input.secret);
    credentialType = validated.credentialType;
    keyPrefix = validated.keyPrefix;
    plaintext = validated.normalizedJson;
    metadata = validated.metadata;
  } else {
    const rawKey = input.secret.trim();
    if (rawKey.length < 16 || rawKey.length > 512) {
      throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
    }
    keyPrefix = maskSecretKey(rawKey);
    plaintext = rawKey;
    if (provider === "alibaba" && input.region) {
      metadata = { region: input.region };
    }
  }

  const encryptedKey = encryptSecret(plaintext, keyPurpose(provider));
  const now = new Date();
  const enabled = input.enabled ?? true;
  const priority = Math.max(0, Math.min(1000, Math.round(input.priority ?? 10)));

  const created = await db.transaction(async (tx) => {
    await acquirePoolLock(tx, provider);

    const existingActive = await tx
      .select({ id: providerApiKeys.id })
      .from(providerApiKeys)
      .where(and(eq(providerApiKeys.provider, provider), eq(providerApiKeys.isActivePointer, true)))
      .limit(1);

    const shouldActivate = enabled && (Boolean(input.makeActive) || existingActive.length === 0);
    if (shouldActivate) {
      await tx
        .update(providerApiKeys)
        .set({ isActivePointer: false, updatedAt: now })
        .where(and(eq(providerApiKeys.provider, provider), eq(providerApiKeys.isActivePointer, true)));
    }

    const [row] = await tx
      .insert(providerApiKeys)
      .values({
        provider,
        credentialType,
        label,
        keyPrefix,
        encryptedKey,
        credentialMetadata: metadata,
        priority,
        enabled,
        isActivePointer: shouldActivate,
        createdBy: actorId,
        updatedBy: actorId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await recordConfigAudit(tx, {
      actorUserId: actorId,
      action: "admin.ai_provider_key.add",
      entityType: "provider_api_key",
      entityId: row!.id,
      after: {
        provider,
        credentialType,
        label: row!.label,
        keyPrefix: row!.keyPrefix,
        priority: row!.priority,
        enabled: row!.enabled,
        isActivePointer: row!.isActivePointer,
      },
      summary: `Added ${provider} credential (${row!.label})`,
    });

    return row!;
  });

  return toPublicKey(created);
}

export async function updateProviderKey(
  db: Database,
  actorId: string,
  provider: ActiveAiProvider,
  keyId: string,
  input: {
    label?: string;
    secret?: string;
    priority?: number;
    enabled?: boolean;
    makeActive?: boolean;
    clearCooldown?: boolean;
  },
): Promise<PublicProviderKey> {
  const now = new Date();

  const updated = await db.transaction(async (tx) => {
    await acquirePoolLock(tx, provider);

    const [existing] = await tx
      .select()
      .from(providerApiKeys)
      .where(and(eq(providerApiKeys.id, keyId), eq(providerApiKeys.provider, provider)))
      .for("update");
    if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const nextEnabled = input.enabled ?? existing.enabled;
    const patch: Partial<typeof providerApiKeys.$inferInsert> = {
      updatedBy: actorId,
      updatedAt: now,
    };
    let secretRotated = false;

    if (input.label !== undefined) {
      const trimmed = input.label.trim().slice(0, 80);
      if (trimmed.length < 2) throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
      patch.label = trimmed;
    }
    if (input.priority !== undefined) {
      patch.priority = Math.max(0, Math.min(1000, Math.round(input.priority)));
    }
    if (input.enabled !== undefined) {
      patch.enabled = input.enabled;
    }
    if (input.clearCooldown) {
      patch.cooldownUntil = null;
      patch.consecutiveErrors = 0;
      patch.lastErrorCode = null;
      patch.lastErrorMessage = null;
    }
    if (input.secret !== undefined && input.secret.trim().length > 0) {
      secretRotated = true;
      if (provider === "vertex") {
        const validated = validateVertexCredentialJson(input.secret);
        patch.credentialType = validated.credentialType;
        patch.keyPrefix = validated.keyPrefix;
        patch.encryptedKey = encryptSecret(validated.normalizedJson, keyPurpose(provider));
        patch.credentialMetadata = validated.metadata;
      } else {
        const rawKey = input.secret.trim();
        if (rawKey.length < 16 || rawKey.length > 512) {
          throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
        }
        patch.keyPrefix = maskSecretKey(rawKey);
        patch.encryptedKey = encryptSecret(rawKey, keyPurpose(provider));
      }
      patch.consecutiveErrors = 0;
      patch.cooldownUntil = null;
      patch.lastErrorCode = null;
      patch.lastErrorMessage = null;
      patch.lastErrorAt = null;
    }

    if (input.makeActive && nextEnabled) {
      await tx
        .update(providerApiKeys)
        .set({ isActivePointer: false, updatedAt: now })
        .where(and(eq(providerApiKeys.provider, provider), eq(providerApiKeys.isActivePointer, true)));
      patch.isActivePointer = true;
      patch.cooldownUntil = null;
    } else if (!nextEnabled && existing.isActivePointer) {
      patch.isActivePointer = false;
    }

    const [row] = await tx
      .update(providerApiKeys)
      .set(patch)
      .where(eq(providerApiKeys.id, keyId))
      .returning();

    // If the active pointer was disabled, promote the next eligible enabled key.
    if (!nextEnabled && existing.isActivePointer) {
      const [nextCandidate] = await tx
        .select({ id: providerApiKeys.id })
        .from(providerApiKeys)
        .where(and(eq(providerApiKeys.provider, provider), eq(providerApiKeys.enabled, true)))
        .orderBy(asc(providerApiKeys.priority), asc(providerApiKeys.createdAt))
        .limit(1);
      if (nextCandidate) {
        await tx
          .update(providerApiKeys)
          .set({ isActivePointer: true, updatedAt: now })
          .where(eq(providerApiKeys.id, nextCandidate.id));
      }
    }

    await recordConfigAudit(tx, {
      actorUserId: actorId,
      action: "admin.ai_provider_key.update",
      entityType: "provider_api_key",
      entityId: row!.id,
      before: {
        provider,
        label: existing.label,
        keyPrefix: existing.keyPrefix,
        priority: existing.priority,
        enabled: existing.enabled,
        isActivePointer: existing.isActivePointer,
      },
      after: {
        provider,
        label: row!.label,
        keyPrefix: row!.keyPrefix,
        priority: row!.priority,
        enabled: row!.enabled,
        isActivePointer: row!.isActivePointer,
        secretRotated,
      },
      summary: `Updated ${provider} credential (${row!.label})${secretRotated ? " [rotated]" : ""}`,
    });

    return row!;
  });

  return toPublicKey(updated);
}

export async function deleteProviderKey(
  db: Database,
  actorId: string,
  provider: ActiveAiProvider,
  keyId: string,
): Promise<{ deleted: true; keyPrefix: string; label: string }> {
  const now = new Date();

  return db.transaction(async (tx) => {
    await acquirePoolLock(tx, provider);

    const [existing] = await tx
      .select()
      .from(providerApiKeys)
      .where(and(eq(providerApiKeys.id, keyId), eq(providerApiKeys.provider, provider)))
      .for("update");
    if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    await tx.delete(providerApiKeys).where(eq(providerApiKeys.id, keyId));

    if (existing.isActivePointer) {
      const [nextCandidate] = await tx
        .select({ id: providerApiKeys.id })
        .from(providerApiKeys)
        .where(and(eq(providerApiKeys.provider, provider), eq(providerApiKeys.enabled, true)))
        .orderBy(asc(providerApiKeys.priority), asc(providerApiKeys.createdAt))
        .limit(1);
      if (nextCandidate) {
        await tx
          .update(providerApiKeys)
          .set({ isActivePointer: true, updatedAt: now })
          .where(eq(providerApiKeys.id, nextCandidate.id));
      }
    }

    await recordConfigAudit(tx, {
      actorUserId: actorId,
      action: "admin.ai_provider_key.delete",
      entityType: "provider_api_key",
      entityId: keyId,
      before: {
        provider,
        label: existing.label,
        keyPrefix: existing.keyPrefix,
        credentialType: existing.credentialType,
      },
      summary: `Deleted ${provider} credential (${existing.label})`,
    });

    return { deleted: true as const, keyPrefix: existing.keyPrefix, label: existing.label };
  });
}

export async function hasConfiguredProviderCredential(
  db: Database,
  provider: ActiveAiProvider,
): Promise<boolean> {
  if (
    provider === "vertex"
    && (
      process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
      || process.env.GOOGLE_CLOUD_PROJECT?.trim()
      || process.env.K_SERVICE?.trim()
    )
  ) {
    // Also check DB pool below if authMode is db_pool; for general readiness, server ADC counts when not db_only.
    const cfg = await getEffectiveProviderConfig(db, "vertex");
    if (cfg.endpointConfig.authMode !== "db_pool") return true;
  }
  const [row] = await db
    .select({ id: providerApiKeys.id })
    .from(providerApiKeys)
    .where(and(eq(providerApiKeys.provider, provider), eq(providerApiKeys.enabled, true)))
    .limit(1);
  return Boolean(row);
}

export async function getDecryptedProviderCredentialById(
  db: Database,
  provider: ActiveAiProvider,
  keyId: string,
): Promise<{
  id: string;
  label: string;
  credentialType: ProviderCredentialType;
  secret: string;
  metadata: ProviderCredentialMetadata;
} | null> {
  const [row] = await db
    .select()
    .from(providerApiKeys)
    .where(and(eq(providerApiKeys.id, keyId), eq(providerApiKeys.provider, provider)))
    .limit(1);
  if (!row) return null;
  const decrypted = decryptSecret(row.encryptedKey, keyPurpose(provider));
  if (!decrypted) return null;
  return {
    id: row.id,
    label: row.label,
    credentialType: row.credentialType,
    secret: decrypted,
    metadata: row.credentialMetadata ?? {},
  };
}

function isNetworkFailoverError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === "TimeoutError"
    || err.name === "AbortError"
    || /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|socket hang up/i.test(err.message)
  );
}

async function recordKeyFailureAndAdvance(
  db: Database,
  provider: ActiveAiProvider,
  failedKeyId: string,
  nextKeyId: string | null,
  category: ProviderErrorCategory,
  errorCode: string,
  errorMessage: string,
  allowPointerAdvance: boolean,
): Promise<void> {
  const now = new Date();
  const sanitizedMsg = sanitizeProviderErrorMessage(errorMessage);
  const cooldownMs = category === "AUTH_INVALID"
    ? COOLDOWN_AUTH_MS
    : category === "QUOTA_OR_BILLING"
      ? COOLDOWN_QUOTA_MS
      : category === "RATE_LIMIT"
        ? COOLDOWN_RATE_LIMIT_MS
        : 0;
  const cooldownUntil = cooldownMs > 0 ? new Date(now.getTime() + cooldownMs) : null;

  await db.transaction(async (tx) => {
    await acquirePoolLock(tx, provider);

    const [current] = await tx
      .select()
      .from(providerApiKeys)
      .where(and(eq(providerApiKeys.id, failedKeyId), eq(providerApiKeys.provider, provider)))
      .for("update");
    if (!current) return;

    const nextConsecutive = current.consecutiveErrors + 1;
    const shouldAutoDisable =
      category === "AUTH_INVALID" && nextConsecutive >= AUTO_DISABLE_AUTH_ERROR_THRESHOLD;
    const shouldMovePointer =
      (allowPointerAdvance || shouldAutoDisable)
      && current.isActivePointer
      && nextKeyId !== null
      && nextKeyId !== failedKeyId;

    await tx
      .update(providerApiKeys)
      .set({
        consecutiveErrors: nextConsecutive,
        lastErrorCode: errorCode.slice(0, 48),
        lastErrorMessage: sanitizedMsg,
        lastErrorAt: now,
        cooldownUntil,
        enabled: shouldAutoDisable ? false : current.enabled,
        isActivePointer: shouldMovePointer || shouldAutoDisable ? false : current.isActivePointer,
        updatedAt: now,
      })
      .where(eq(providerApiKeys.id, failedKeyId));

    if (shouldMovePointer && nextKeyId) {
      const [candidate] = await tx
        .select({ id: providerApiKeys.id, enabled: providerApiKeys.enabled })
        .from(providerApiKeys)
        .where(and(eq(providerApiKeys.id, nextKeyId), eq(providerApiKeys.provider, provider)))
        .for("update");

      if (candidate?.enabled) {
        await tx
          .update(providerApiKeys)
          .set({ isActivePointer: false, updatedAt: now })
          .where(and(eq(providerApiKeys.provider, provider), eq(providerApiKeys.isActivePointer, true)));
        await tx
          .update(providerApiKeys)
          .set({ isActivePointer: true, updatedAt: now })
          .where(eq(providerApiKeys.id, candidate.id));
      }
    }
  });
}

/**
 * Executes an API call against a provider using sticky-until-error failover over `provider_api_keys`.
 *
 * Strict guarantees:
 * - Zero background pings on standby keys.
 * - `preferredKeyId` (used for polling an existing async job) NEVER changes the global active pointer
 *   and NEVER cross-polls another credential on 4xx or 5xx.
 * - Advisory-locked pointer rotation prevents unique-index races.
 * - Cooldowns and auto-disable prevent hammering dead keys.
 */
export async function executeWithProviderKey<T>(
  db: Database,
  provider: ActiveAiProvider,
  operation: (credential: {
    secret: string;
    keyId: string | null;
    credentialType: ProviderCredentialType;
    metadata: ProviderCredentialMetadata;
  }) => Promise<T>,
  options?: { preferredKeyId?: string | null },
): Promise<{
  result: T;
  keyId: string | null;
  keyLabel?: string | null;
  keyPrefix?: string | null;
  failoverAttempts?: number;
  failoverErrors?: string[];
}> {
  const now = new Date();
  const enabledKeys = await db
    .select()
    .from(providerApiKeys)
    .where(and(eq(providerApiKeys.provider, provider), eq(providerApiKeys.enabled, true)))
    .orderBy(asc(providerApiKeys.priority), asc(providerApiKeys.createdAt));

  // Strict pinned-key mode (for async job polling bound to a specific account/workspace).
  if (options?.preferredKeyId) {
    const [pinned] = await db
      .select()
      .from(providerApiKeys)
      .where(and(eq(providerApiKeys.id, options.preferredKeyId), eq(providerApiKeys.provider, provider)))
      .limit(1);
    if (!pinned) {
      throw new ApiError(503, "PROVIDER_KEY_MISSING", "errors.unavailable");
    }
    const decrypted = decryptSecret(pinned.encryptedKey, keyPurpose(provider));
    if (!decrypted) {
      throw new ApiError(503, "KEY_DECRYPT_FAILED", "errors.unavailable");
    }
    try {
      const result = await operation({
        secret: decrypted,
        keyId: pinned.id,
        credentialType: pinned.credentialType,
        metadata: pinned.credentialMetadata ?? {},
      });
      await db
        .update(providerApiKeys)
        .set({ lastUsedAt: new Date(), updatedAt: new Date() })
        .where(eq(providerApiKeys.id, pinned.id));
      return {
        result,
        keyId: pinned.id,
        keyLabel: pinned.label,
        keyPrefix: pinned.keyPrefix,
        failoverAttempts: 0,
      };
    } catch (err) {
      attachExecutionTelemetry(err, {
        keyId: pinned.id,
        keyLabel: pinned.label,
        keyPrefix: pinned.keyPrefix,
        failoverAttempts: 0,
        authSource: "db_pool",
      });
      throw err;
    }
  }

  if (enabledKeys.length === 0) {
    throw new ApiError(503, "PROVIDER_NOT_CONFIGURED", "errors.unavailable");
  }

  // Order keys starting from active pointer, deprioritizing keys still in cooldown.
  let startIndex = enabledKeys.findIndex((k) => k.isActivePointer);
  if (startIndex < 0) {
    startIndex = 0;
    await db.transaction(async (tx) => {
      await acquirePoolLock(tx, provider);
      const [alreadyActive] = await tx
        .select({ id: providerApiKeys.id })
        .from(providerApiKeys)
        .where(and(eq(providerApiKeys.provider, provider), eq(providerApiKeys.isActivePointer, true)))
        .limit(1);
      if (!alreadyActive) {
        await tx
          .update(providerApiKeys)
          .set({ isActivePointer: true, updatedAt: now })
          .where(and(eq(providerApiKeys.id, enabledKeys[0]!.id), eq(providerApiKeys.enabled, true)));
      }
    });
  }

  const rotated = [...enabledKeys.slice(startIndex), ...enabledKeys.slice(0, startIndex)];
  const ready = rotated.filter((k) => !k.cooldownUntil || k.cooldownUntil.getTime() <= now.getTime());
  const cooling = rotated.filter((k) => k.cooldownUntil && k.cooldownUntil.getTime() > now.getTime());
  const ordered = ready.length > 0 ? [...ready, ...cooling] : rotated;

  let lastError: unknown = null;
  let lastCandidate: (typeof ordered)[number] | null = null;
  let outageAttempts = 0;
  let failoverAttempts = 0;
  const failoverErrors: string[] = [];

  for (let i = 0; i < ordered.length; i += 1) {
    const candidate = ordered[i]!;
    lastCandidate = candidate;
    const nextCandidate = ordered.length > 1 ? ordered[(i + 1) % ordered.length]! : null;

    let decrypted: string | null;
    try {
      decrypted = decryptSecret(candidate.encryptedKey, keyPurpose(provider));
    } catch (err) {
      if (err instanceof SecretConfigError) throw err;
      decrypted = null;
    }

    if (!decrypted) {
      await recordKeyFailureAndAdvance(
        db,
        provider,
        candidate.id,
        nextCandidate?.id ?? null,
        "AUTH_INVALID",
        "KEY_DECRYPT_FAILED",
        "Stored credential failed decryption.",
        true,
      );
      failoverAttempts += 1;
      if (failoverErrors.length < 8) failoverErrors.push("KEY_DECRYPT_FAILED");
      lastError = new ApiError(503, "KEY_DECRYPT_FAILED", "errors.unavailable");
      continue;
    }

    try {
      const result = await operation({
        secret: decrypted,
        keyId: candidate.id,
        credentialType: candidate.credentialType,
        metadata: candidate.credentialMetadata ?? {},
      });
      await db
        .update(providerApiKeys)
        .set({
          lastUsedAt: new Date(),
          consecutiveErrors: 0,
          cooldownUntil: null,
          updatedAt: new Date(),
        })
        .where(eq(providerApiKeys.id, candidate.id));
      return {
        result,
        keyId: candidate.id,
        keyLabel: candidate.label,
        keyPrefix: candidate.keyPrefix,
        failoverAttempts,
        ...(failoverErrors.length > 0 ? { failoverErrors } : {}),
      };
    } catch (err) {
      lastError = err;
      const isApiErr = err instanceof ProviderApiError;
      const isNetErr = isNetworkFailoverError(err);

      if (isApiErr && !err.shouldFailover) {
        if (err.category === "MODEL_PERMISSION") {
          log.warn("Provider model permission error (key kept active)", {
            provider,
            keyId: candidate.id,
            code: err.code,
          });
        }
        attachExecutionTelemetry(err, {
          keyId: candidate.id,
          keyLabel: candidate.label,
          keyPrefix: candidate.keyPrefix,
          failoverAttempts,
          ...(failoverErrors.length > 0 ? { failoverErrors } : {}),
          authSource: "db_pool",
        });
        throw err;
      }
      if (!isApiErr && !isNetErr) {
        attachExecutionTelemetry(err, {
          keyId: candidate.id,
          keyLabel: candidate.label,
          keyPrefix: candidate.keyPrefix,
          failoverAttempts,
          ...(failoverErrors.length > 0 ? { failoverErrors } : {}),
          authSource: "db_pool",
        });
        throw err;
      }

      const category: ProviderErrorCategory = isApiErr ? err.category : "PROVIDER_OUTAGE";
      const errorCode = isApiErr ? err.code : "NETWORK_ERROR";
      const errorMessage = err instanceof Error ? err.message : "Provider request failed";
      failoverAttempts += 1;
      if (failoverErrors.length < 8) failoverErrors.push(errorCode);

      await recordKeyFailureAndAdvance(
        db,
        provider,
        candidate.id,
        nextCandidate?.id ?? null,
        category,
        errorCode,
        errorMessage,
        true,
      );

      log.warn("Provider credential failover triggered", {
        provider,
        failedKeyId: candidate.id,
        nextKeyId: nextCandidate?.id ?? null,
        category,
        errorCode,
      });

      if (category === "PROVIDER_OUTAGE") {
        outageAttempts += 1;
        if (outageAttempts >= MAX_OUTAGE_ATTEMPTS) break;
      }
    }
  }

  const finalError = lastError instanceof Error
    ? lastError
    : new ApiError(503, "ALL_PROVIDER_KEYS_EXHAUSTED", "errors.unavailable");
  attachExecutionTelemetry(finalError, {
    keyId: lastCandidate?.id ?? null,
    keyLabel: lastCandidate?.label ?? null,
    keyPrefix: lastCandidate?.keyPrefix ?? null,
    failoverAttempts,
    ...(failoverErrors.length > 0 ? { failoverErrors } : {}),
    authSource: "db_pool",
  });
  throw finalError;
}

/**
 * On-demand read-only credit balance check for an ElevenLabs key (GET /v1/user/subscription).
 * Records audit log atomically and accurately propagates upstream failures.
 */
export async function checkElevenLabsKeyCredits(
  db: Database,
  actorId: string | null,
  keyId: string,
): Promise<{
  ok: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  key: PublicProviderKey;
}> {
  const [row] = await db
    .select()
    .from(providerApiKeys)
    .where(and(eq(providerApiKeys.id, keyId), eq(providerApiKeys.provider, "elevenlabs")))
    .limit(1);
  if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const apiKey = decryptSecret(row.encryptedKey, keyPurpose("elevenlabs"));
  if (!apiKey) {
    throw new ApiError(500, "KEY_DECRYPT_FAILED", "errors.internal");
  }

  const config = await getEffectiveProviderConfig(db, "elevenlabs");
  const baseUrl = buildElevenLabsApiBaseUrl(config.endpointConfig);

  const response = await fetch(`${baseUrl}/v1/user/subscription`, {
    method: "GET",
    headers: { "xi-api-key": apiKey, Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });

  const now = new Date();
  if (!response.ok) {
    const rawBody = await response.text().catch(() => "");
    const sanitized = sanitizeProviderErrorMessage(rawBody || `HTTP ${response.status}`);
    const errorCode = `HTTP_${response.status}`;

    const [updated] = await db.transaction(async (tx) => {
      const res = await tx
        .update(providerApiKeys)
        .set({
          lastErrorCode: errorCode,
          lastErrorMessage: sanitized,
          lastErrorAt: now,
          creditsCheckedAt: now,
          updatedAt: now,
        })
        .where(eq(providerApiKeys.id, keyId))
        .returning();
      if (actorId) {
        await recordConfigAudit(tx, {
          actorUserId: actorId,
          action: "admin.ai_provider_key.check",
          entityType: "provider_api_key",
          entityId: keyId,
          extra: { provider: "elevenlabs", ok: false, errorCode },
        });
      }
      return res;
    });

    return {
      ok: false,
      errorCode,
      errorMessage: sanitized,
      key: toPublicKey(updated!),
    };
  }

  const data = (await response.json()) as {
    tier?: string;
    character_count?: number;
    character_limit?: number;
    next_character_count_reset_unix?: number;
  };
  const characterCount = typeof data.character_count === "number" ? Math.max(0, Math.round(data.character_count)) : null;
  const characterLimit = typeof data.character_limit === "number" ? Math.max(0, Math.round(data.character_limit)) : null;
  const remaining = characterCount !== null && characterLimit !== null
    ? Math.max(0, characterLimit - characterCount)
    : null;
  const nextReset = typeof data.next_character_count_reset_unix === "number" && data.next_character_count_reset_unix > 0
    ? new Date(data.next_character_count_reset_unix * 1000)
    : null;

  const [updated] = await db.transaction(async (tx) => {
    const res = await tx
      .update(providerApiKeys)
      .set({
        cachedCharacterCount: characterCount,
        cachedCreditLimit: characterLimit,
        cachedRemainingCredits: remaining,
        cachedTier: typeof data.tier === "string" ? data.tier.slice(0, 48) : null,
        cachedNextResetAt: nextReset,
        creditsCheckedAt: now,
        lastErrorCode: null,
        lastErrorMessage: null,
        updatedAt: now,
      })
      .where(eq(providerApiKeys.id, keyId))
      .returning();

    if (actorId) {
      await recordConfigAudit(tx, {
        actorUserId: actorId,
        action: "admin.ai_provider_key.check",
        entityType: "provider_api_key",
        entityId: keyId,
        extra: { provider: "elevenlabs", ok: true, tier: data.tier ?? null, remaining },
      });
    }
    return res;
  });

  return {
    ok: true,
    errorCode: null,
    errorMessage: null,
    key: toPublicKey(updated!),
  };
}
