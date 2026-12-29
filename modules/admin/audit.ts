import "server-only";
import { and, desc, eq, gte, ilike, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { auditLogs, user } from "@/db/schema";

export { recordConfigAudit, sanitizeAuditDetails } from "./audit-writer";

export const auditLogFilterSchema = z.object({
  entityType: z.string().trim().max(48).optional(),
  action: z.string().trim().max(80).optional(),
  actorUserId: z.uuid().optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  q: z.string().trim().max(120).optional(),
  cursor: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export type AuditLogFilters = z.infer<typeof auditLogFilterSchema>;

export async function listConfigAuditLogs(filters: AuditLogFilters) {
  const db = getDatabase();
  const pattern = filters.q ? `%${filters.q.replace(/[\\%_]/g, "\\$&")}%` : null;
  const baseWhere = and(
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
  );
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(auditLogs)
    .leftJoin(user, eq(user.id, auditLogs.actorUserId))
    .where(baseWhere);
  const totalPages = Math.max(1, Math.ceil(total / filters.limit));
  const useCursor = Boolean(filters.cursor && !filters.page);
  const currentPage = useCursor ? 1 : Math.min(Math.max(1, filters.page ?? 1), totalPages);
  const offset = useCursor ? 0 : (currentPage - 1) * filters.limit;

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
        baseWhere,
        useCursor && filters.cursor
          ? sql`(${auditLogs.createdAt}, ${auditLogs.id}) < (
              SELECT created_at, id FROM audit_logs WHERE id = ${filters.cursor}
            )`
          : undefined,
      ),
    )
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(filters.limit + 1)
    .offset(offset);

  const items = rows.slice(0, filters.limit).map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
  }));
  return {
    items,
    nextCursor: rows.length > filters.limit ? items.at(-1)?.id ?? null : null,
    total,
    page: currentPage,
    totalPages,
    limit: filters.limit,
  };
}
