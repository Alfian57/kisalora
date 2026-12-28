import { asc, desc, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { elevenlabsApiKeys } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { decryptSecret, encryptSecret, maskSecretKey } from "@/lib/crypto/secrets";
import { createLogger } from "@/lib/logger";

const log = createLogger("elevenlabs-key-pool");
const KEY_PURPOSE = "elevenlabs-api-key-v1";

export class ElevenLabsApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly shouldFailover: boolean;

  constructor(message: string, status: number, code: string, shouldFailover: boolean) {
    super(message);
    this.name = "ElevenLabsApiError";
    this.status = status;
    this.code = code;
    this.shouldFailover = shouldFailover;
  }
}

export function isElevenLabsFailoverStatus(status: number, bodyText = ""): boolean {
  if (status === 401 || status === 402 || status === 403 || status === 429) return true;
  if (status >= 500) return true;
  const lower = bodyText.toLowerCase();
  return (
    lower.includes("quota_exceeded")
    || lower.includes("paid_plan_required")
    || lower.includes("invalid_api_key")
    || lower.includes("detected_unusual_activity")
    || lower.includes("too_many_concurrent_requests")
  );
}

export type PublicElevenLabsKey = {
  id: string;
  label: string;
  keyPrefix: string;
  priority: number;
  enabled: boolean;
  isActivePointer: boolean;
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

function toPublicKey(row: typeof elevenlabsApiKeys.$inferSelect): PublicElevenLabsKey {
  return {
    id: row.id,
    label: row.label,
    keyPrefix: row.keyPrefix,
    priority: row.priority,
    enabled: row.enabled,
    isActivePointer: row.isActivePointer,
    lastErrorCode: row.lastErrorCode,
    lastErrorMessage: row.lastErrorMessage,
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

export async function listElevenLabsKeys(db: Database): Promise<PublicElevenLabsKey[]> {
  const rows = await db
    .select()
    .from(elevenlabsApiKeys)
    .orderBy(desc(elevenlabsApiKeys.isActivePointer), asc(elevenlabsApiKeys.priority), asc(elevenlabsApiKeys.createdAt));
  return rows.map(toPublicKey);
}

export async function addElevenLabsKey(
  db: Database,
  actorId: string,
  input: { label: string; apiKey: string; priority?: number; enabled?: boolean; makeActive?: boolean },
): Promise<PublicElevenLabsKey> {
  const rawKey = input.apiKey.trim();
  if (rawKey.length < 16 || rawKey.length > 256) {
    throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  }
  const encryptedKey = encryptSecret(rawKey, KEY_PURPOSE);
  const keyPrefix = maskSecretKey(rawKey);
  const now = new Date();
  const enabled = input.enabled ?? true;

  const created = await db.transaction(async (tx) => {
    const existingActive = await tx
      .select({ id: elevenlabsApiKeys.id })
      .from(elevenlabsApiKeys)
      .where(eq(elevenlabsApiKeys.isActivePointer, true))
      .limit(1);
    const shouldActivate = enabled && (Boolean(input.makeActive) || existingActive.length === 0);
    if (shouldActivate) {
      await tx
        .update(elevenlabsApiKeys)
        .set({ isActivePointer: false, updatedAt: now })
        .where(eq(elevenlabsApiKeys.isActivePointer, true));
    }
    const [row] = await tx
      .insert(elevenlabsApiKeys)
      .values({
        label: input.label.trim().slice(0, 80),
        keyPrefix,
        encryptedKey,
        priority: input.priority ?? 10,
        enabled,
        isActivePointer: shouldActivate,
        createdBy: actorId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return row!;
  });
  return toPublicKey(created);
}

export async function updateElevenLabsKey(
  db: Database,
  keyId: string,
  input: { label?: string; apiKey?: string; priority?: number; enabled?: boolean; makeActive?: boolean },
): Promise<PublicElevenLabsKey> {
  const now = new Date();
  const updated = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(elevenlabsApiKeys)
      .where(eq(elevenlabsApiKeys.id, keyId))
      .for("update");
    if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const nextEnabled = input.enabled ?? existing.enabled;
    const patch: Partial<typeof elevenlabsApiKeys.$inferInsert> = {
      updatedAt: now,
      ...(input.label !== undefined ? { label: input.label.trim().slice(0, 80) } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    };

    if (input.apiKey !== undefined && input.apiKey.trim().length > 0) {
      const rawKey = input.apiKey.trim();
      if (rawKey.length < 16 || rawKey.length > 256) {
        throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
      }
      patch.encryptedKey = encryptSecret(rawKey, KEY_PURPOSE);
      patch.keyPrefix = maskSecretKey(rawKey);
      patch.lastErrorCode = null;
      patch.lastErrorMessage = null;
      patch.lastErrorAt = null;
      patch.consecutiveErrors = 0;
    }

    if (input.makeActive && nextEnabled) {
      await tx
        .update(elevenlabsApiKeys)
        .set({ isActivePointer: false, updatedAt: now })
        .where(eq(elevenlabsApiKeys.isActivePointer, true));
      patch.isActivePointer = true;
    } else if (!nextEnabled && existing.isActivePointer) {
      patch.isActivePointer = false;
    }

    const [row] = await tx
      .update(elevenlabsApiKeys)
      .set(patch)
      .where(eq(elevenlabsApiKeys.id, keyId))
      .returning();

    if (!nextEnabled && existing.isActivePointer) {
      const [fallback] = await tx
        .select({ id: elevenlabsApiKeys.id })
        .from(elevenlabsApiKeys)
        .where(eq(elevenlabsApiKeys.enabled, true))
        .orderBy(asc(elevenlabsApiKeys.priority), asc(elevenlabsApiKeys.createdAt))
        .limit(1);
      if (fallback) {
        await tx
          .update(elevenlabsApiKeys)
          .set({ isActivePointer: true, updatedAt: now })
          .where(eq(elevenlabsApiKeys.id, fallback.id));
      }
    }

    return row!;
  });
  return toPublicKey(updated);
}

export async function deleteElevenLabsKey(db: Database, keyId: string): Promise<{ id: string; deleted: true }> {
  const now = new Date();
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(elevenlabsApiKeys)
      .where(eq(elevenlabsApiKeys.id, keyId))
      .for("update");
    if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    await tx.delete(elevenlabsApiKeys).where(eq(elevenlabsApiKeys.id, keyId));
    if (existing.isActivePointer) {
      const [next] = await tx
        .select({ id: elevenlabsApiKeys.id })
        .from(elevenlabsApiKeys)
        .where(eq(elevenlabsApiKeys.enabled, true))
        .orderBy(asc(elevenlabsApiKeys.priority), asc(elevenlabsApiKeys.createdAt))
        .limit(1);
      if (next) {
        await tx
          .update(elevenlabsApiKeys)
          .set({ isActivePointer: true, updatedAt: now })
          .where(eq(elevenlabsApiKeys.id, next.id));
      }
    }
  });
  return { id: keyId, deleted: true };
}

export async function hasConfiguredElevenLabsKey(db: Database): Promise<boolean> {
  const rows = await db
    .select({ id: elevenlabsApiKeys.id })
    .from(elevenlabsApiKeys)
    .where(eq(elevenlabsApiKeys.enabled, true))
    .limit(1);
  if (rows.length > 0) return true;
  return Boolean(process.env.ELEVENLABS_API_KEY?.trim());
}

/**
 * Strictly sticky-until-error failover executor:
 * - Always uses the single active sticky key first (zero round-robin).
 * - NEVER pings or checks standby keys while the active key succeeds.
 * - ONLY on a failover-worthy error (401/402/403/429/5xx/network), records the failure on the current key,
 *   flips `is_active_pointer` atomically to the next enabled key in priority order, and retries immediately.
 */
export async function executeWithElevenLabsKey<T>(
  db: Database,
  operation: (apiKey: string, keyId: string | null) => Promise<T>,
  options?: { preferredKeyId?: string | null },
): Promise<{ result: T; keyId: string | null }> {
  const enabledKeys = await db
    .select()
    .from(elevenlabsApiKeys)
    .where(eq(elevenlabsApiKeys.enabled, true))
    .orderBy(asc(elevenlabsApiKeys.priority), asc(elevenlabsApiKeys.createdAt));

  if (enabledKeys.length === 0) {
    const envKey = process.env.ELEVENLABS_API_KEY?.trim();
    if (!envKey) {
      throw new ElevenLabsApiError(
        "No enabled ElevenLabs API keys configured in Admin or ELEVENLABS_API_KEY.",
        503,
        "ELEVENLABS_NO_KEYS",
        false,
      );
    }
    const result = await operation(envKey, null);
    return { result, keyId: null };
  }

  // Order starting from the sticky active pointer (or preferredKeyId when polling a specific submission)
  let startIndex = enabledKeys.findIndex((k) =>
    options?.preferredKeyId ? k.id === options.preferredKeyId : k.isActivePointer,
  );
  if (startIndex < 0) startIndex = 0;

  const ordered = [
    ...enabledKeys.slice(startIndex),
    ...enabledKeys.slice(0, startIndex),
  ];

  // Ensure DB pointer is set if none was marked active yet
  if (!options?.preferredKeyId && !enabledKeys.some((k) => k.isActivePointer)) {
    await db.transaction(async (tx) => {
      await tx.update(elevenlabsApiKeys).set({ isActivePointer: false }).where(eq(elevenlabsApiKeys.isActivePointer, true));
      await tx.update(elevenlabsApiKeys).set({ isActivePointer: true, updatedAt: new Date() }).where(eq(elevenlabsApiKeys.id, ordered[0]!.id));
    }).catch(() => undefined);
  }

  let lastError: unknown = null;

  for (let i = 0; i < ordered.length; i += 1) {
    const current = ordered[i]!;
    const plaintextKey = decryptSecret(current.encryptedKey, KEY_PURPOSE);
    if (!plaintextKey) {
      await recordKeyFailureAndAdvance(db, current.id, ordered[i + 1]?.id ?? null, "KEY_DECRYPT_FAILED", "Could not decrypt stored API key.");
      continue;
    }

    try {
      const result = await operation(plaintextKey, current.id);
      await db
        .update(elevenlabsApiKeys)
        .set({
          lastUsedAt: new Date(),
          consecutiveErrors: 0,
          updatedAt: new Date(),
        })
        .where(eq(elevenlabsApiKeys.id, current.id))
        .catch(() => undefined);
      return { result, keyId: current.id };
    } catch (error) {
      lastError = error;
      const shouldFailover = error instanceof ElevenLabsApiError
        ? error.shouldFailover
        : isNetworkFailoverError(error);

      if (!shouldFailover) {
        throw error;
      }

      const code = error instanceof ElevenLabsApiError ? error.code : "NETWORK_ERROR";
      const msg = error instanceof Error ? error.message.slice(0, 240) : "Unknown ElevenLabs error";
      const nextKey = ordered[(i + 1) % ordered.length];
      const nextKeyId = nextKey && nextKey.id !== current.id ? nextKey.id : null;

      log.warn("ElevenLabs sticky key failed; advancing active pointer to next standby key.", {
        failedKeyId: current.id,
        nextKeyId,
        code,
        attemptIndex: i + 1,
        poolSize: ordered.length,
      });

      await recordKeyFailureAndAdvance(db, current.id, nextKeyId, code, msg);

      // If preferredKeyId was explicitly pinned (e.g. polling an async job owned by that workspace key),
      // don't cross-poll another workspace's generation_id unless 5xx network failure.
      if (options?.preferredKeyId && error instanceof ElevenLabsApiError && error.status < 500) {
        throw error;
      }
    }
  }

  throw lastError ?? new ElevenLabsApiError("All ElevenLabs API keys in the pool failed.", 503, "ELEVENLABS_POOL_EXHAUSTED", false);
}

function isNetworkFailoverError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === "TimeoutError" || error.name === "AbortError" || /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND/i.test(error.message);
}

async function recordKeyFailureAndAdvance(
  db: Database,
  failedKeyId: string,
  nextKeyId: string | null,
  errorCode: string,
  errorMessage: string,
): Promise<void> {
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(elevenlabsApiKeys)
      .set({
        isActivePointer: nextKeyId ? false : undefined,
        lastErrorCode: errorCode.slice(0, 48),
        lastErrorMessage: errorMessage.slice(0, 500),
        lastErrorAt: now,
        consecutiveErrors: sql`${elevenlabsApiKeys.consecutiveErrors} + 1`,
        updatedAt: now,
      })
      .where(eq(elevenlabsApiKeys.id, failedKeyId));

    if (nextKeyId) {
      await tx
        .update(elevenlabsApiKeys)
        .set({ isActivePointer: false, updatedAt: now })
        .where(eq(elevenlabsApiKeys.isActivePointer, true));
      await tx
        .update(elevenlabsApiKeys)
        .set({ isActivePointer: true, updatedAt: now })
        .where(eq(elevenlabsApiKeys.id, nextKeyId));
    }
  }).catch(() => undefined);
}

/**
 * Manual on-demand per-key credit balance inspection (Req #21).
 * Invokes GET /v1/user/subscription ONLY for the specifically requested key ID.
 * Never called automatically in the background for standby keys.
 */
export async function checkElevenLabsKeyCredits(
  db: Database,
  keyId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PublicElevenLabsKey> {
  const [row] = await db
    .select()
    .from(elevenlabsApiKeys)
    .where(eq(elevenlabsApiKeys.id, keyId))
    .limit(1);
  if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const apiKey = decryptSecret(row.encryptedKey, KEY_PURPOSE);
  if (!apiKey) {
    throw new ApiError(500, "KEY_DECRYPT_FAILED", "errors.internal");
  }

  const baseUrl = (process.env.ELEVENLABS_BASE_URL?.trim() || "https://api.elevenlabs.io").replace(/\/+$/, "");
  const response = await fetchImpl(`${baseUrl}/v1/user/subscription`, {
    method: "GET",
    headers: { "xi-api-key": apiKey, Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });

  const now = new Date();
  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    const [updatedErr] = await db
      .update(elevenlabsApiKeys)
      .set({
        lastErrorCode: `HTTP_${response.status}`,
        lastErrorMessage: errText.slice(0, 300) || `HTTP ${response.status}`,
        lastErrorAt: now,
        creditsCheckedAt: now,
        updatedAt: now,
      })
      .where(eq(elevenlabsApiKeys.id, keyId))
      .returning();
    return toPublicKey(updatedErr ?? row);
  }

  const data = (await response.json()) as {
    tier?: string;
    character_count?: number;
    character_limit?: number;
    next_character_count_reset_unix?: number | null;
  };
  const used = typeof data.character_count === "number" ? Math.max(0, Math.round(data.character_count)) : 0;
  const limit = typeof data.character_limit === "number" ? Math.max(0, Math.round(data.character_limit)) : 0;
  const remaining = Math.max(0, limit - used);
  const nextResetAt = typeof data.next_character_count_reset_unix === "number" && data.next_character_count_reset_unix > 0
    ? new Date(data.next_character_count_reset_unix * 1000)
    : null;

  const [updated] = await db
    .update(elevenlabsApiKeys)
    .set({
      cachedCharacterCount: used,
      cachedCreditLimit: limit,
      cachedRemainingCredits: remaining,
      cachedTier: typeof data.tier === "string" ? data.tier.slice(0, 48) : null,
      cachedNextResetAt: nextResetAt,
      creditsCheckedAt: now,
      lastErrorCode: null,
      lastErrorMessage: null,
      updatedAt: now,
    })
    .where(eq(elevenlabsApiKeys.id, keyId))
    .returning();

  return toPublicKey(updated ?? row);
}
