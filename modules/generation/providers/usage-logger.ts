import { lt } from "drizzle-orm";
import type { Database } from "@/db/connect";
import {
  aiProviderLogs,
  type AiProviderLogCategory,
  type AiProviderLogMetadata,
  type AiProviderLogMode,
  type AiProviderLogStatus,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getAiProviderLogRetentionDays } from "@/lib/config";
import { sanitizeProviderErrorMessage } from "@/lib/crypto/secrets";
import { createLogger } from "@/lib/logger";
import type { ModelProvider } from "../model-registry";
import type { ProviderExecutionTelemetry } from "./types";

const log = createLogger("ai-provider-usage");

const SENSITIVE_META_KEY_PATTERN =
  /(pass(word|phrase)?|secret|token|authorization|cookie|api[-_]?key|xi[-_]?api[-_]?key|x[-_]?api[-_]?key|webhook[-_]?key|signature|credit[-_]?card|cvv|prompt|script|dialogue|lyrics|sample[-_]?text|messages?|content|email|private[-_]?key|encrypted[-_]?key|credential[-_]?json|service[-_]?account|base64|bytesBase64|inlineData|file[-_]?path)/i;

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

const errorTelemetryMap = new WeakMap<object, ProviderExecutionTelemetry>();

export function attachExecutionTelemetry(
  error: unknown,
  telemetry: ProviderExecutionTelemetry,
): void {
  if (typeof error === "object" && error !== null) {
    const existing = errorTelemetryMap.get(error);
    errorTelemetryMap.set(error, { ...existing, ...telemetry });
  }
}

export function getExecutionTelemetry(error: unknown): ProviderExecutionTelemetry | undefined {
  if (typeof error === "object" && error !== null) {
    return errorTelemetryMap.get(error);
  }
  return undefined;
}

function scrubLogText(raw: string, maxLength: number): string {
  return sanitizeProviderErrorMessage(raw.replace(EMAIL_PATTERN, "[REDACTED]"), maxLength);
}

export function sanitizeProviderLogMetadata(
  raw?: Record<string, unknown> | AiProviderLogMetadata | null,
): AiProviderLogMetadata {
  if (!raw || typeof raw !== "object") return {};
  const out: AiProviderLogMetadata = {};
  let keysAdded = 0;

  for (const [rawKey, value] of Object.entries(raw)) {
    if (keysAdded >= 32) break;
    if (value === undefined || value === null) continue;
    const key = rawKey.trim().slice(0, 48);
    if (!key || SENSITIVE_META_KEY_PATTERN.test(key)) continue;

    if (typeof value === "boolean") {
      out[key] = value;
      keysAdded += 1;
    } else if (typeof value === "number") {
      if (Number.isFinite(value)) {
        out[key] = value;
        keysAdded += 1;
      }
    } else if (typeof value === "string") {
      const cleaned = scrubLogText(value, 180);
      if (cleaned) {
        out[key] = cleaned;
        keysAdded += 1;
      }
    } else if (Array.isArray(value)) {
      const items = value
        .slice(0, 8)
        .filter((item): item is string | number | boolean =>
          typeof item === "string" || typeof item === "number" || typeof item === "boolean",
        )
        .map((item) => scrubLogText(String(item), 80))
        .filter(Boolean);
      if (items.length > 0) {
        out[key] = items;
        keysAdded += 1;
      }
    }
  }

  return out;
}

function clampNonNegInt(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.round(value));
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function classifyProviderLogError(error: unknown): {
  status: Exclude<AiProviderLogStatus, "SUCCESS">;
  httpStatus: number | null;
  errorCode: string;
  errorCategory: string;
  errorMessage: string;
  telemetry?: ProviderExecutionTelemetry;
} {
  const telemetry = getExecutionTelemetry(error);
  const rawMessage = error instanceof Error ? error.message : String(error);
  const errorMessage = scrubLogText(rawMessage || "Provider request failed", 400);

  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return {
      status: "TIMEOUT",
      httpStatus: 504,
      errorCode: "REQUEST_TIMEOUT",
      errorCategory: "TIMEOUT",
      errorMessage,
      telemetry,
    };
  }

  if (isObjectRecord(error)) {
    const code = typeof error.code === "string" ? error.code : undefined;
    const statusNum = typeof error.status === "number" && Number.isInteger(error.status)
      ? error.status
      : null;
    const category = typeof error.category === "string" ? error.category : undefined;
    const errorName = error instanceof Error ? error.name : undefined;

    if (
      statusNum === 504
      || (code && /TIMEOUT/i.test(code))
      || /timed out|ETIMEDOUT/i.test(rawMessage)
    ) {
      return {
        status: "TIMEOUT",
        httpStatus: statusNum ?? 504,
        errorCode: (code ?? "PROVIDER_TIMEOUT").slice(0, 64),
        errorCategory: "TIMEOUT",
        errorMessage,
        telemetry,
      };
    }

    if (
      errorName === "ModerationError"
      || code === "CONTENT_POLICY_VIOLATION"
      || code === "CONTENT_POLICY_BLOCKED"
      || code === "MODERATION_UNAVAILABLE"
      || code === "PROVIDER_DISABLED"
      || code === "MODEL_DISABLED"
      || code === "PROVIDER_BUDGET_EXCEEDED"
      || code === "PROVIDER_BUDGET_UNAVAILABLE"
    ) {
      return {
        status: "BLOCKED",
        httpStatus: statusNum,
        errorCode: (code ?? "BLOCKED").slice(0, 64),
        errorCategory: (
          code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? "PROVIDER_DISABLED"
            : code?.includes("BUDGET")
              ? "QUOTA_OR_BILLING"
              : "CONTENT_POLICY"
        ),
        errorMessage,
        telemetry,
      };
    }

    if (category) {
      return {
        status: "ERROR",
        httpStatus: statusNum,
        errorCode: (code ?? "PROVIDER_ERROR").slice(0, 64),
        errorCategory: category.slice(0, 32),
        errorMessage,
        telemetry,
      };
    }

    if (error instanceof ApiError) {
      return {
        status: "ERROR",
        httpStatus: error.status,
        errorCode: error.code.slice(0, 64),
        errorCategory: error.status >= 500 ? "PROVIDER_OUTAGE" : "BAD_REQUEST",
        errorMessage,
        telemetry,
      };
    }
  }

  const isNetwork = /fetch failed|ECONNRESET|ENOTFOUND|socket hang up/i.test(rawMessage);
  return {
    status: "ERROR",
    httpStatus: null,
    errorCode: isNetwork ? "NETWORK_ERROR" : "PROVIDER_ERROR",
    errorCategory: isNetwork ? "NETWORK_ERROR" : "PROVIDER_OUTAGE",
    errorMessage,
    telemetry,
  };
}

export type RecordAiProviderLogInput = {
  provider: ModelProvider;
  providerMode: AiProviderLogMode;
  category: AiProviderLogCategory;
  operation: string;
  feature?: string | null;
  modelCode?: string | null;
  providerModelId?: string | null;
  endpoint?: string | null;
  status: AiProviderLogStatus;
  httpStatus?: number | null;
  startedAt: Date;
  completedAt?: Date;
  providerKeyId?: string | null;
  keyLabelSnapshot?: string | null;
  keyPrefixSnapshot?: string | null;
  failoverAttempts?: number;
  jobId?: string | null;
  ownerUserId?: string | null;
  providerRequestId?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cachedTokens?: number | null;
  estimatedCostMicroUsd?: number | null;
  actualCostMicroUsd?: number | null;
  errorCode?: string | null;
  errorCategory?: string | null;
  errorMessage?: string | null;
  metadata?: AiProviderLogMetadata | Record<string, unknown> | null;
};

function canInsertIntoDb(db: Database | undefined | null): db is Database {
  return Boolean(db && typeof (db as unknown as { insert?: unknown }).insert === "function");
}

function normalizeEndpoint(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = scrubLogText(raw.split("?")[0] ?? raw, 160);
  return cleaned || null;
}

/**
 * Records a privacy-safe AI provider usage telemetry row in PostgreSQL.
 * Strictly fail-open: logging failures never abort media jobs, LLM completions,
 * or health checks, and run on the top-level DB handle so rolled-back business
 * transactions still preserve provider error diagnostics.
 */
export async function recordAiProviderLog(
  db: Database | undefined | null,
  input: RecordAiProviderLogInput,
): Promise<void> {
  const completedAt = input.completedAt ?? new Date();
  const startedAt = input.startedAt;
  const responseTimeMs = Math.max(0, Math.round(completedAt.getTime() - startedAt.getTime()));
  const failoverAttempts = Math.max(0, Math.round(input.failoverAttempts ?? 0));
  const sanitizedMeta = sanitizeProviderLogMetadata(input.metadata);
  const sanitizedError = input.errorMessage ? scrubLogText(input.errorMessage, 400) : null;
  const keyLabel = input.keyLabelSnapshot
    ? scrubLogText(input.keyLabelSnapshot, 80)
    : input.providerMode === "mock"
      ? "Mock"
      : sanitizedMeta.authSource === "adc_env"
        ? "Server ADC"
        : null;
  const keyPrefix = input.keyPrefixSnapshot ? scrubLogText(input.keyPrefixSnapshot, 64) : null;

  const logMeta = {
    provider: input.provider,
    providerMode: input.providerMode,
    category: input.category,
    operation: input.operation,
    feature: input.feature ?? "general",
    modelCode: input.modelCode ?? null,
    status: input.status,
    httpStatus: input.httpStatus ?? null,
    responseTimeMs,
    failoverAttempts,
    errorCode: input.errorCode ?? null,
  };
  if (input.status === "SUCCESS") {
    log.info("AI provider request completed", logMeta);
  } else {
    log.warn("AI provider request did not succeed", logMeta);
  }

  if (!canInsertIntoDb(db)) return;

  try {
    await db.insert(aiProviderLogs).values({
      provider: input.provider,
      providerMode: input.providerMode,
      category: input.category,
      operation: input.operation.trim().slice(0, 48) || "unknown",
      feature: (input.feature?.trim() || "general").slice(0, 48),
      modelCode: input.modelCode ? input.modelCode.trim().slice(0, 48) : null,
      providerModelId: input.providerModelId ? input.providerModelId.trim().slice(0, 80) : null,
      endpoint: normalizeEndpoint(input.endpoint),
      status: input.status,
      httpStatus:
        typeof input.httpStatus === "number" && Number.isInteger(input.httpStatus)
          ? input.httpStatus
          : null,
      responseTimeMs,
      startedAt,
      completedAt,
      providerKeyId: input.providerKeyId ?? null,
      keyLabelSnapshot: keyLabel,
      keyPrefixSnapshot: keyPrefix,
      failoverAttempts,
      jobId: input.jobId ?? null,
      ownerUserId: input.ownerUserId ?? null,
      providerRequestId: input.providerRequestId
        ? scrubLogText(input.providerRequestId, 160)
        : null,
      inputTokens: clampNonNegInt(input.inputTokens),
      outputTokens: clampNonNegInt(input.outputTokens),
      cachedTokens: clampNonNegInt(input.cachedTokens),
      estimatedCostMicroUsd: clampNonNegInt(input.estimatedCostMicroUsd),
      actualCostMicroUsd: clampNonNegInt(input.actualCostMicroUsd),
      errorCode: input.errorCode ? input.errorCode.trim().slice(0, 64) : null,
      errorCategory: input.errorCategory ? input.errorCategory.trim().slice(0, 32) : null,
      errorMessage: sanitizedError,
      metadata: sanitizedMeta,
      createdAt: completedAt,
    });
  } catch (err) {
    log.warn("Failed to persist AI provider usage log (fail-open)", {
      provider: input.provider,
      operation: input.operation,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Deletes AI provider usage logs older than the configured retention window
 * (default 90 days via AI_PROVIDER_LOG_RETENTION_DAYS).
 */
export async function pruneOldAiProviderLogs(
  db: Database,
  retentionDays = getAiProviderLogRetentionDays(),
  now = new Date(),
): Promise<number> {
  const safeDays = Math.min(3650, Math.max(1, Math.round(retentionDays)));
  const cutoff = new Date(now.getTime() - safeDays * 86_400_000);
  const deleted = await db
    .delete(aiProviderLogs)
    .where(lt(aiProviderLogs.createdAt, cutoff))
    .returning({ id: aiProviderLogs.id });
  return deleted.length;
}
