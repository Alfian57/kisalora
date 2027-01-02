import "server-only";
import { and, desc, eq, gte, ilike, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db/connect";
import {
  aiProviderLogs,
  user,
  type AiProviderLogCategory,
  type AiProviderLogMetadata,
  type AiProviderLogMode,
  type AiProviderLogStatus,
} from "@/db/schema";
import type { ModelProvider } from "@/modules/generation/model-registry";

export const aiProviderLogRanges = ["24h", "7d", "30d", "90d", "all"] as const;
export type AiProviderLogRange = (typeof aiProviderLogRanges)[number];

export const aiProviderLogProviders = [
  "elevenlabs",
  "vertex",
  "alibaba",
  "nexabot",
  "mock",
] as const;

export const aiProviderLogModes = ["live", "mock"] as const;
export const aiProviderLogCategories = ["media", "llm", "audio_tool", "health_check"] as const;
export const aiProviderLogStatuses = ["SUCCESS", "ERROR", "TIMEOUT", "BLOCKED"] as const;

export const aiProviderLogFilterSchema = z.object({
  provider: z.enum(aiProviderLogProviders).optional(),
  providerMode: z.enum(aiProviderLogModes).optional(),
  category: z.enum(aiProviderLogCategories).optional(),
  status: z.enum(aiProviderLogStatuses).optional(),
  range: z.enum(aiProviderLogRanges).default("7d"),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export type AiProviderLogFilters = z.infer<typeof aiProviderLogFilterSchema>;

export type AiProviderLogItem = {
  id: string;
  provider: ModelProvider;
  providerMode: AiProviderLogMode;
  category: AiProviderLogCategory;
  operation: string;
  feature: string;
  modelCode: string | null;
  providerModelId: string | null;
  endpoint: string | null;
  status: AiProviderLogStatus;
  httpStatus: number | null;
  responseTimeMs: number;
  startedAt: string;
  completedAt: string;
  providerKeyId: string | null;
  keyLabelSnapshot: string | null;
  keyPrefixSnapshot: string | null;
  failoverAttempts: number;
  jobId: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  providerRequestId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedTokens: number | null;
  estimatedCostMicroUsd: number | null;
  actualCostMicroUsd: number | null;
  errorCode: string | null;
  errorCategory: string | null;
  errorMessage: string | null;
  metadata: AiProviderLogMetadata;
  createdAt: string;
};

export type AiProviderLogMetrics = {
  totalCalls: number;
  liveCalls: number;
  mockCalls: number;
  successCalls: number;
  errorCalls: number;
  timeoutCalls: number;
  blockedCalls: number;
  successRatePct: number;
  avgResponseTimeMs: number;
  p95ResponseTimeMs: number;
  failoverCalls: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  liveCostMicroUsd: number;
};

export type AiProviderLogsPage = {
  metrics: AiProviderLogMetrics;
  items: AiProviderLogItem[];
  total: number;
  page: number;
  totalPages: number;
  limit: number;
};

function resolveRangeStart(range: AiProviderLogRange, now: Date): Date | null {
  if (range === "all") return null;
  const hours = range === "24h" ? 24 : range === "7d" ? 7 * 24 : range === "30d" ? 30 * 24 : 90 * 24;
  return new Date(now.getTime() - hours * 3_600_000);
}

function buildWhereClause(filters: AiProviderLogFilters, now: Date) {
  const fromDate = filters.from
    ? new Date(filters.from)
    : resolveRangeStart(filters.range, now);
  const toDate = filters.to ? new Date(filters.to) : null;
  const pattern = filters.q ? `%${filters.q.replace(/[\\%_]/g, "\\$&")}%` : null;

  return and(
    filters.provider ? eq(aiProviderLogs.provider, filters.provider) : undefined,
    filters.providerMode ? eq(aiProviderLogs.providerMode, filters.providerMode) : undefined,
    filters.category ? eq(aiProviderLogs.category, filters.category) : undefined,
    filters.status ? eq(aiProviderLogs.status, filters.status) : undefined,
    fromDate ? gte(aiProviderLogs.createdAt, fromDate) : undefined,
    toDate ? lte(aiProviderLogs.createdAt, toDate) : undefined,
    pattern
      ? or(
          ilike(aiProviderLogs.modelCode, pattern),
          ilike(aiProviderLogs.providerModelId, pattern),
          ilike(aiProviderLogs.operation, pattern),
          ilike(aiProviderLogs.feature, pattern),
          ilike(aiProviderLogs.endpoint, pattern),
          ilike(aiProviderLogs.providerRequestId, pattern),
          ilike(aiProviderLogs.errorCode, pattern),
          ilike(aiProviderLogs.keyLabelSnapshot, pattern),
          ilike(user.email, pattern),
          ilike(user.name, pattern),
        )
      : undefined,
  );
}

function selectLogColumns() {
  return {
    id: aiProviderLogs.id,
    provider: aiProviderLogs.provider,
    providerMode: aiProviderLogs.providerMode,
    category: aiProviderLogs.category,
    operation: aiProviderLogs.operation,
    feature: aiProviderLogs.feature,
    modelCode: aiProviderLogs.modelCode,
    providerModelId: aiProviderLogs.providerModelId,
    endpoint: aiProviderLogs.endpoint,
    status: aiProviderLogs.status,
    httpStatus: aiProviderLogs.httpStatus,
    responseTimeMs: aiProviderLogs.responseTimeMs,
    startedAt: aiProviderLogs.startedAt,
    completedAt: aiProviderLogs.completedAt,
    providerKeyId: aiProviderLogs.providerKeyId,
    keyLabelSnapshot: aiProviderLogs.keyLabelSnapshot,
    keyPrefixSnapshot: aiProviderLogs.keyPrefixSnapshot,
    failoverAttempts: aiProviderLogs.failoverAttempts,
    jobId: aiProviderLogs.jobId,
    ownerUserId: aiProviderLogs.ownerUserId,
    ownerName: user.name,
    ownerEmail: user.email,
    providerRequestId: aiProviderLogs.providerRequestId,
    inputTokens: aiProviderLogs.inputTokens,
    outputTokens: aiProviderLogs.outputTokens,
    cachedTokens: aiProviderLogs.cachedTokens,
    estimatedCostMicroUsd: aiProviderLogs.estimatedCostMicroUsd,
    actualCostMicroUsd: aiProviderLogs.actualCostMicroUsd,
    errorCode: aiProviderLogs.errorCode,
    errorCategory: aiProviderLogs.errorCategory,
    errorMessage: aiProviderLogs.errorMessage,
    metadata: aiProviderLogs.metadata,
    createdAt: aiProviderLogs.createdAt,
  };
}

function serializeLogRow(row: {
  id: string;
  provider: ModelProvider;
  providerMode: AiProviderLogMode;
  category: AiProviderLogCategory;
  operation: string;
  feature: string;
  modelCode: string | null;
  providerModelId: string | null;
  endpoint: string | null;
  status: AiProviderLogStatus;
  httpStatus: number | null;
  responseTimeMs: number;
  startedAt: Date;
  completedAt: Date;
  providerKeyId: string | null;
  keyLabelSnapshot: string | null;
  keyPrefixSnapshot: string | null;
  failoverAttempts: number;
  jobId: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  providerRequestId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedTokens: number | null;
  estimatedCostMicroUsd: number | null;
  actualCostMicroUsd: number | null;
  errorCode: string | null;
  errorCategory: string | null;
  errorMessage: string | null;
  metadata: AiProviderLogMetadata;
  createdAt: Date;
}): AiProviderLogItem {
  return {
    ...row,
    startedAt: row.startedAt.toISOString(),
    completedAt: row.completedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    metadata: row.metadata ?? {},
  };
}

export async function listAiProviderLogsPage(
  db: Database,
  rawFilters?: Partial<AiProviderLogFilters>,
  now = new Date(),
): Promise<AiProviderLogsPage> {
  const filters = aiProviderLogFilterSchema.parse(rawFilters ?? {});
  const baseWhere = buildWhereClause(filters, now);

  const [aggRows] = await Promise.all([
    db
      .select({
        totalCalls: sql<number>`count(*)::int`.mapWith(Number),
        liveCalls: sql<number>`count(*) FILTER (WHERE ${aiProviderLogs.providerMode} = 'live')::int`.mapWith(Number),
        mockCalls: sql<number>`count(*) FILTER (WHERE ${aiProviderLogs.providerMode} = 'mock')::int`.mapWith(Number),
        successCalls: sql<number>`count(*) FILTER (WHERE ${aiProviderLogs.status} = 'SUCCESS')::int`.mapWith(Number),
        errorCalls: sql<number>`count(*) FILTER (WHERE ${aiProviderLogs.status} = 'ERROR')::int`.mapWith(Number),
        timeoutCalls: sql<number>`count(*) FILTER (WHERE ${aiProviderLogs.status} = 'TIMEOUT')::int`.mapWith(Number),
        blockedCalls: sql<number>`count(*) FILTER (WHERE ${aiProviderLogs.status} = 'BLOCKED')::int`.mapWith(Number),
        avgResponseTimeMs: sql<number>`coalesce(round(avg(${aiProviderLogs.responseTimeMs})), 0)::int`.mapWith(Number),
        p95ResponseTimeMs: sql<number>`coalesce(round(percentile_cont(0.95) WITHIN GROUP (ORDER BY ${aiProviderLogs.responseTimeMs})), 0)::int`.mapWith(Number),
        failoverCalls: sql<number>`count(*) FILTER (WHERE ${aiProviderLogs.failoverAttempts} > 0)::int`.mapWith(Number),
        totalInputTokens: sql<number>`coalesce(sum(${aiProviderLogs.inputTokens}), 0)::bigint`.mapWith(Number),
        totalOutputTokens: sql<number>`coalesce(sum(${aiProviderLogs.outputTokens}), 0)::bigint`.mapWith(Number),
        totalCachedTokens: sql<number>`coalesce(sum(${aiProviderLogs.cachedTokens}), 0)::bigint`.mapWith(Number),
        liveCostMicroUsd: sql<number>`coalesce(sum(coalesce(${aiProviderLogs.actualCostMicroUsd}, ${aiProviderLogs.estimatedCostMicroUsd}, 0)) FILTER (WHERE ${aiProviderLogs.providerMode} = 'live' AND ${aiProviderLogs.status} = 'SUCCESS'), 0)::bigint`.mapWith(Number),
      })
      .from(aiProviderLogs)
      .leftJoin(user, eq(user.id, aiProviderLogs.ownerUserId))
      .where(baseWhere),
  ]);

  const agg = aggRows[0];
  const total = Number(agg?.totalCalls ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / filters.limit));
  const currentPage = Math.min(Math.max(1, filters.page), totalPages);
  const offset = (currentPage - 1) * filters.limit;

  const rows = total > 0
    ? await db
        .select(selectLogColumns())
        .from(aiProviderLogs)
        .leftJoin(user, eq(user.id, aiProviderLogs.ownerUserId))
        .where(baseWhere)
        .orderBy(desc(aiProviderLogs.createdAt), desc(aiProviderLogs.id))
        .limit(filters.limit)
        .offset(offset)
    : [];

  const successCalls = Number(agg?.successCalls ?? 0);
  const metrics: AiProviderLogMetrics = {
    totalCalls: total,
    liveCalls: Number(agg?.liveCalls ?? 0),
    mockCalls: Number(agg?.mockCalls ?? 0),
    successCalls,
    errorCalls: Number(agg?.errorCalls ?? 0),
    timeoutCalls: Number(agg?.timeoutCalls ?? 0),
    blockedCalls: Number(agg?.blockedCalls ?? 0),
    successRatePct: total > 0 ? Number(((successCalls / total) * 100).toFixed(1)) : 100,
    avgResponseTimeMs: Number(agg?.avgResponseTimeMs ?? 0),
    p95ResponseTimeMs: Number(agg?.p95ResponseTimeMs ?? 0),
    failoverCalls: Number(agg?.failoverCalls ?? 0),
    totalInputTokens: Number(agg?.totalInputTokens ?? 0),
    totalOutputTokens: Number(agg?.totalOutputTokens ?? 0),
    totalCachedTokens: Number(agg?.totalCachedTokens ?? 0),
    liveCostMicroUsd: Number(agg?.liveCostMicroUsd ?? 0),
  };

  return {
    metrics,
    items: rows.map(serializeLogRow),
    total,
    page: currentPage,
    totalPages,
    limit: filters.limit,
  };
}

export async function listAiProviderLogsForExport(
  db: Database,
  rawFilters?: Partial<Omit<AiProviderLogFilters, "page" | "limit">> & { limit?: number },
  now = new Date(),
): Promise<AiProviderLogItem[]> {
  const safeLimit = Math.min(500, Math.max(1, rawFilters?.limit ?? 500));
  const parsed = aiProviderLogFilterSchema.parse({
    ...rawFilters,
    page: 1,
    limit: 25,
  });
  const baseWhere = buildWhereClause(parsed, now);

  const rows = await db
    .select(selectLogColumns())
    .from(aiProviderLogs)
    .leftJoin(user, eq(user.id, aiProviderLogs.ownerUserId))
    .where(baseWhere)
    .orderBy(desc(aiProviderLogs.createdAt), desc(aiProviderLogs.id))
    .limit(safeLimit);

  return rows.map(serializeLogRow);
}
