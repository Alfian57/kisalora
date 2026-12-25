import "server-only";
import { and, desc, eq, gte, ilike, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import type { Transaction } from "@/db/connect";
import { auditLogs, user } from "@/db/schema";

const redactedKeyPattern = /(password|secret|token|apikey|api_key|credential|authorization|cookie)/i;

const MAX_SANITIZE_DEPTH = 6;

function redactValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") return value.slice(0, 500);
  if (typeof value !== "object") return String(value).slice(0, 500);
  if (depth >= MAX_SANITIZE_DEPTH) return "[object]";
  if (seen.has(value)) return "[circular]";
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => redactValue(item, depth + 1, seen));
    }
    const clean: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (redactedKeyPattern.test(key)) continue;
      clean[key.slice(0, 64)] = redactValue(entry, depth + 1, seen);
    }
    return clean;
  } finally {
    seen.delete(value);
  }
}

function sanitizeJsonValue(value: unknown, depth = 0): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") return value.slice(0, 500);
  if (depth >= MAX_SANITIZE_DEPTH) return "[object]";
  try {
    return JSON.stringify(redactValue(value, depth, new WeakSet())).slice(0, 500);
  } catch {
    return "[unserializable]";
  }
}

export function sanitizeAuditDetails(
  raw: Record<string, unknown>,
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (redactedKeyPattern.test(key)) continue;
    out[key.slice(0, 64)] = sanitizeJsonValue(value);
  }
  return out;
}

export async function recordConfigAudit(
  tx: Transaction,
  input: {
    actorUserId: string | null;
    action: string;
    entityType: string;
    entityId: string;
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
    summary?: string;
    extra?: Record<string, unknown>;
  },
) {
  const details = sanitizeAuditDetails({
    ...(input.summary ? { summary: input.summary } : {}),
    ...(input.before ? { before: input.before } : {}),
    ...(input.after ? { after: input.after } : {}),
    ...(input.extra ?? {}),
  });
  await tx.insert(auditLogs).values({
    actorUserId: input.actorUserId,
    action: input.action.slice(0, 80),
    entityType: input.entityType.slice(0, 48),
    entityId: input.entityId,
    details,
  });
}

export const auditLogFilterSchema = z.object({
  entityType: z.string().trim().max(48).optional(),
  action: z.string().trim().max(80).optional(),
  actorUserId: z.uuid().optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  q: z.string().trim().max(120).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export type AuditLogFilters = z.infer<typeof auditLogFilterSchema>;

export async function listConfigAuditLogs(filters: AuditLogFilters) {
  const db = getDatabase();
  const pattern = filters.q ? `%${filters.q.replace(/[\\%_]/g, "\\$&")}%` : null;

  const rows = await db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      entityId: auditLogs.entityId,
      details: auditLogs.details,
      createdAt: auditLogs.createdAt,
      actorUserId: auditLogs.actorUserId,
      actorName: user.name,
      actorEmail: user.email,
    })
    .from(auditLogs)
    .leftJoin(user, eq(user.id, auditLogs.actorUserId))
    .where(
      and(
        filters.entityType ? eq(auditLogs.entityType, filters.entityType) : undefined,
        filters.action ? ilike(auditLogs.action, `%${filters.action.replace(/[\\%_]/g, "\\$&")}%`) : undefined,
        filters.actorUserId ? eq(auditLogs.actorUserId, filters.actorUserId) : undefined,
        filters.from ? gte(auditLogs.createdAt, new Date(filters.from)) : undefined,
        filters.to ? lte(auditLogs.createdAt, new Date(filters.to)) : undefined,
        pattern
          ? or(
              ilike(auditLogs.action, pattern),
              ilike(auditLogs.entityType, pattern),
              ilike(user.name, pattern),
              ilike(user.email, pattern),
              sql`${auditLogs.details}::text ILIKE ${pattern}`,
            )
          : undefined,
        filters.cursor
          ? sql`(${auditLogs.createdAt}, ${auditLogs.id}) < (
              SELECT created_at, id FROM audit_logs WHERE id = ${filters.cursor}
            )`
          : undefined,
      ),
    )
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(filters.limit + 1);

  const items = rows.slice(0, filters.limit).map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
  }));
  return {
    items,
    nextCursor: rows.length > filters.limit ? items.at(-1)?.id ?? null : null,
  };
}
