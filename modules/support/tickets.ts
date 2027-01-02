import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDatabase } from "@/db/client";
import type { Database, Transaction } from "@/db/connect";
import { auditLogs, supportTicketMessages, supportTickets, user } from "@/db/schema";
import { ApiError } from "@/lib/http";
import { recordConfigAudit } from "@/modules/admin/audit";
import {
  type AdminTicketDetail,
  type AdminTicketMetrics,
  type AdminTicketSummary,
  type SupportTicketStatus,
  type TicketMessageDto,
  type UserTicketDetail,
  type UserTicketSummary,
  type adminReplyTicketSchema,
  type adminTicketFilterSchema,
  type adminUpdateTicketSchema,
  type createTicketSchema,
  type userReplyTicketSchema,
  type userTicketFilterSchema,
  type userUpdateTicketSchema,
} from "./ticket-contracts";
import type { z } from "zod";

const MAX_ACTIVE_TICKETS_PER_USER = 20;
export const TICKET_REOPEN_WINDOW_DAYS = 14;
const TICKET_REOPEN_WINDOW_MS = TICKET_REOPEN_WINDOW_DAYS * 86_400_000;
const activeStatuses: SupportTicketStatus[] = ["open", "in_progress", "waiting_user"];

async function isTicketLockedByAdmin(dbOrTx: Database | Transaction, ticketId: string): Promise<boolean> {
  const [latest] = await dbOrTx
    .select({ details: auditLogs.details })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.entityType, "support_ticket"),
        eq(auditLogs.entityId, ticketId),
        sql`${auditLogs.details} ? 'lockedByAdmin'`,
      ),
    )
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(1);
  return latest?.details?.lockedByAdmin === true;
}

export function evaluateTicketReopenState(
  ticket: { status: SupportTicketStatus; closedAt: Date | null },
  lockedByAdmin: boolean,
  now = new Date(),
): { canReopen: boolean; reopenBlockedReason: "locked_by_admin" | "window_expired" | null } {
  if (ticket.status !== "closed") {
    return { canReopen: false, reopenBlockedReason: null };
  }
  if (lockedByAdmin) {
    return { canReopen: false, reopenBlockedReason: "locked_by_admin" };
  }
  if (ticket.closedAt && now.getTime() - ticket.closedAt.getTime() > TICKET_REOPEN_WINDOW_MS) {
    return { canReopen: false, reopenBlockedReason: "window_expired" };
  }
  return { canReopen: true, reopenBlockedReason: null };
}

function generateTicketNumber(): string {
  const now = new Date();
  const ym = `${String(now.getUTCFullYear()).slice(-2)}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const suffix = randomBytes(3).toString("hex").toUpperCase();
  return `TKT-${ym}-${suffix}`;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function mapUserSummary(row: typeof supportTickets.$inferSelect): UserTicketSummary {
  return {
    id: row.id,
    ticketNumber: row.ticketNumber,
    subject: row.subject,
    category: row.category,
    priority: row.priority,
    status: row.status,
    lastReplyRole: row.lastReplyRole,
    messageCount: row.messageCount,
    lastMessageAt: row.lastMessageAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listUserTickets(
  userId: string,
  filters: z.infer<typeof userTicketFilterSchema>,
): Promise<{ items: UserTicketSummary[]; nextCursor: string | null; total: number; page: number; totalPages: number; limit: number }> {
  const db = getDatabase();
  const pattern = filters.q ? `%${escapeLike(filters.q)}%` : null;
  const baseWhere = and(
    eq(supportTickets.userId, userId),
    filters.status !== "all" ? eq(supportTickets.status, filters.status) : undefined,
    pattern
      ? or(
          ilike(supportTickets.ticketNumber, pattern),
          ilike(supportTickets.subject, pattern),
        )
      : undefined,
  );
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(supportTickets)
    .where(baseWhere);
  const totalPages = Math.max(1, Math.ceil(total / filters.limit));
  const useCursor = Boolean(filters.cursor && !filters.page);
  const currentPage = useCursor ? 1 : Math.min(Math.max(1, filters.page ?? 1), totalPages);
  const offset = useCursor ? 0 : (currentPage - 1) * filters.limit;

  const rows = await db
    .select()
    .from(supportTickets)
    .where(
      and(
        baseWhere,
        useCursor && filters.cursor
          ? sql`(${supportTickets.lastMessageAt}, ${supportTickets.id}) < (
              SELECT last_message_at, id FROM support_tickets WHERE id = ${filters.cursor} AND user_id = ${userId}
            )`
          : undefined,
      ),
    )
    .orderBy(desc(supportTickets.lastMessageAt), desc(supportTickets.id))
    .limit(filters.limit + 1)
    .offset(offset);

  const items = rows.slice(0, filters.limit).map(mapUserSummary);
  return {
    items,
    nextCursor: rows.length > filters.limit ? items.at(-1)?.id ?? null : null,
    total,
    page: currentPage,
    totalPages,
    limit: filters.limit,
  };
}

export async function getUserTicketDetail(userId: string, ticketId: string): Promise<UserTicketDetail> {
  const db = getDatabase();
  const [ticket] = await db
    .select()
    .from(supportTickets)
    .where(and(eq(supportTickets.id, ticketId), eq(supportTickets.userId, userId)))
    .limit(1);

  if (!ticket) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }

  const [rows, lockedByAdmin] = await Promise.all([
    db
      .select({
        id: supportTicketMessages.id,
        authorRole: supportTicketMessages.authorRole,
        authorName: user.name,
        body: supportTicketMessages.body,
        internalNote: supportTicketMessages.internalNote,
        createdAt: supportTicketMessages.createdAt,
      })
      .from(supportTicketMessages)
      .leftJoin(user, eq(user.id, supportTicketMessages.authorUserId))
      .where(
        and(
          eq(supportTicketMessages.ticketId, ticket.id),
          eq(supportTicketMessages.internalNote, false),
        ),
      )
      .orderBy(asc(supportTicketMessages.createdAt), asc(supportTicketMessages.id))
      .limit(200),
    isTicketLockedByAdmin(db, ticket.id),
  ]);

  const messages: TicketMessageDto[] = rows.map((row) => ({
    id: row.id,
    authorRole: row.authorRole,
    authorName: row.authorRole === "admin" ? "Kisalora Support" : row.authorName,
    body: row.body,
    internalNote: false,
    createdAt: row.createdAt.toISOString(),
  }));
  const reopenState = evaluateTicketReopenState(ticket, lockedByAdmin);

  return {
    ...mapUserSummary(ticket),
    messages,
    ...reopenState,
  };
}

export async function createUserTicket(
  userId: string,
  input: z.infer<typeof createTicketSchema>,
): Promise<UserTicketDetail> {
  const db = getDatabase();
  const createdId = await db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("update");
    const [{ activeCount }] = await tx
      .select({ activeCount: sql<number>`count(*)::int` })
      .from(supportTickets)
      .where(and(eq(supportTickets.userId, userId), inArray(supportTickets.status, activeStatuses)));

    if ((activeCount ?? 0) >= MAX_ACTIVE_TICKETS_PER_USER) {
      throw new ApiError(429, "TICKET_LIMIT_REACHED", "errors.rateLimited");
    }

    const now = new Date();
    const [inserted] = await tx
      .insert(supportTickets)
      .values({
        ticketNumber: generateTicketNumber(),
        userId,
        subject: input.subject,
        category: input.category,
        priority: input.priority,
        status: "open",
        lastReplyRole: "user",
        messageCount: 1,
        lastMessageAt: now,
        updatedAt: now,
      })
      .returning({ id: supportTickets.id });

    await tx.insert(supportTicketMessages).values({
      ticketId: inserted.id,
      authorUserId: userId,
      authorRole: "user",
      body: input.body,
      internalNote: false,
      createdAt: now,
    });

    return inserted.id;
  });

  return getUserTicketDetail(userId, createdId);
}

export async function replyToUserTicket(
  userId: string,
  ticketId: string,
  input: z.infer<typeof userReplyTicketSchema>,
): Promise<UserTicketDetail> {
  const db = getDatabase();
  await db.transaction(async (tx) => {
    const [ticket] = await tx
      .select()
      .from(supportTickets)
      .where(and(eq(supportTickets.id, ticketId), eq(supportTickets.userId, userId)))
      .for("update");

    if (!ticket) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
    if (ticket.status === "closed") {
      throw new ApiError(409, "TICKET_CLOSED", "errors.conflict");
    }
    if (ticket.messageCount >= 200) {
      throw new ApiError(429, "TICKET_MESSAGE_LIMIT", "errors.rateLimited");
    }

    const now = new Date();
    const nextStatus: SupportTicketStatus =
      ticket.status === "waiting_user" || ticket.status === "resolved" ? "open" : ticket.status;

    await tx.insert(supportTicketMessages).values({
      ticketId: ticket.id,
      authorUserId: userId,
      authorRole: "user",
      body: input.body,
      internalNote: false,
      createdAt: now,
    });

    await tx
      .update(supportTickets)
      .set({
        status: nextStatus,
        lastReplyRole: "user",
        messageCount: sql`${supportTickets.messageCount} + 1`,
        lastMessageAt: now,
        resolvedAt: nextStatus === "open" ? null : ticket.resolvedAt,
        updatedAt: now,
      })
      .where(eq(supportTickets.id, ticket.id));
  });

  return getUserTicketDetail(userId, ticketId);
}

export async function updateUserTicketStatus(
  userId: string,
  ticketId: string,
  input: z.infer<typeof userUpdateTicketSchema>,
): Promise<UserTicketDetail> {
  const db = getDatabase();
  await db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("update");
    const [ticket] = await tx
      .select()
      .from(supportTickets)
      .where(and(eq(supportTickets.id, ticketId), eq(supportTickets.userId, userId)))
      .for("update");

    if (!ticket) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }

    const now = new Date();
    if (input.action === "close") {
      await tx
        .update(supportTickets)
        .set({
          status: "closed",
          closedAt: now,
          updatedAt: now,
        })
        .where(eq(supportTickets.id, ticket.id));
    } else {
      if (ticket.status === "closed") {
        const lockedByAdmin = await isTicketLockedByAdmin(tx, ticket.id);
        const reopenState = evaluateTicketReopenState(ticket, lockedByAdmin, now);
        if (!reopenState.canReopen) {
          if (reopenState.reopenBlockedReason === "locked_by_admin") {
            throw new ApiError(403, "TICKET_LOCKED_BY_ADMIN", "errors.forbidden");
          }
          throw new ApiError(409, "TICKET_REOPEN_WINDOW_EXPIRED", "errors.conflict");
        }
      }
      if (!activeStatuses.includes(ticket.status)) {
        const [{ activeCount }] = await tx
          .select({ activeCount: sql<number>`count(*)::int` })
          .from(supportTickets)
          .where(and(eq(supportTickets.userId, userId), inArray(supportTickets.status, activeStatuses)));
        if ((activeCount ?? 0) >= MAX_ACTIVE_TICKETS_PER_USER) {
          throw new ApiError(429, "TICKET_LIMIT_REACHED", "errors.rateLimited");
        }
      }
      await tx
        .update(supportTickets)
        .set({
          status: "open",
          closedAt: null,
          resolvedAt: null,
          updatedAt: now,
        })
        .where(eq(supportTickets.id, ticket.id));
    }
  });

  return getUserTicketDetail(userId, ticketId);
}

export async function getAdminTicketMetrics(): Promise<AdminTicketMetrics> {
  const db = getDatabase();
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      open: sql<number>`count(*) FILTER (WHERE ${supportTickets.status} = 'open')::int`,
      inProgress: sql<number>`count(*) FILTER (WHERE ${supportTickets.status} = 'in_progress')::int`,
      waitingUser: sql<number>`count(*) FILTER (WHERE ${supportTickets.status} = 'waiting_user')::int`,
      resolved: sql<number>`count(*) FILTER (WHERE ${supportTickets.status} = 'resolved')::int`,
      closed: sql<number>`count(*) FILTER (WHERE ${supportTickets.status} = 'closed')::int`,
      urgentActive: sql<number>`count(*) FILTER (WHERE ${supportTickets.priority} = 'urgent' AND ${supportTickets.status} IN ('open', 'in_progress', 'waiting_user'))::int`,
    })
    .from(supportTickets);

  return {
    total: row?.total ?? 0,
    open: row?.open ?? 0,
    inProgress: row?.inProgress ?? 0,
    waitingUser: row?.waitingUser ?? 0,
    resolved: row?.resolved ?? 0,
    closed: row?.closed ?? 0,
    urgentActive: row?.urgentActive ?? 0,
  };
}

export async function listAdminTickets(
  filters: z.infer<typeof adminTicketFilterSchema>,
): Promise<{ items: AdminTicketSummary[]; nextCursor: string | null; total: number; page: number; totalPages: number; limit: number }> {
  const db = getDatabase();
  const creator = alias(user, "ticket_creator");
  const assignee = alias(user, "ticket_assignee");
  const pattern = filters.q ? `%${escapeLike(filters.q)}%` : null;

  const statusCondition =
    filters.status === "all"
      ? undefined
      : filters.status === "active"
        ? inArray(supportTickets.status, activeStatuses)
        : eq(supportTickets.status, filters.status);

  const baseWhere = and(
    statusCondition,
    filters.priority !== "all" ? eq(supportTickets.priority, filters.priority) : undefined,
    filters.category !== "all" ? eq(supportTickets.category, filters.category) : undefined,
    pattern
      ? or(
          ilike(supportTickets.ticketNumber, pattern),
          ilike(supportTickets.subject, pattern),
          ilike(creator.name, pattern),
          ilike(creator.email, pattern),
        )
      : undefined,
  );
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(supportTickets)
    .leftJoin(creator, eq(creator.id, supportTickets.userId))
    .where(baseWhere);
  const totalPages = Math.max(1, Math.ceil(total / filters.limit));
  const useCursor = Boolean(filters.cursor && !filters.page);
  const currentPage = useCursor ? 1 : Math.min(Math.max(1, filters.page ?? 1), totalPages);
  const offset = useCursor ? 0 : (currentPage - 1) * filters.limit;

  const rows = await db
    .select({
      ticket: supportTickets,
      userName: creator.name,
      userEmail: creator.email,
      assignedAdminName: assignee.name,
    })
    .from(supportTickets)
    .leftJoin(creator, eq(creator.id, supportTickets.userId))
    .leftJoin(assignee, eq(assignee.id, supportTickets.assignedAdminId))
    .where(
      and(
        baseWhere,
        useCursor && filters.cursor
          ? sql`(${supportTickets.lastMessageAt}, ${supportTickets.id}) < (
              SELECT last_message_at, id FROM support_tickets WHERE id = ${filters.cursor}
            )`
          : undefined,
      ),
    )
    .orderBy(desc(supportTickets.lastMessageAt), desc(supportTickets.id))
    .limit(filters.limit + 1)
    .offset(offset);

  const items: AdminTicketSummary[] = rows.slice(0, filters.limit).map((row) => ({
    ...mapUserSummary(row.ticket),
    userId: row.ticket.userId,
    userName: row.userName,
    userEmail: row.userEmail,
    assignedAdminId: row.ticket.assignedAdminId,
    assignedAdminName: row.assignedAdminName,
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

export async function getAdminTicketDetail(ticketId: string): Promise<AdminTicketDetail> {
  const db = getDatabase();
  const creator = alias(user, "ticket_creator");
  const assignee = alias(user, "ticket_assignee");

  const [row] = await db
    .select({
      ticket: supportTickets,
      userName: creator.name,
      userEmail: creator.email,
      assignedAdminName: assignee.name,
    })
    .from(supportTickets)
    .leftJoin(creator, eq(creator.id, supportTickets.userId))
    .leftJoin(assignee, eq(assignee.id, supportTickets.assignedAdminId))
    .where(eq(supportTickets.id, ticketId))
    .limit(1);

  if (!row) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }

  const [msgRows, lockedByAdmin] = await Promise.all([
    db
      .select({
        id: supportTicketMessages.id,
        authorRole: supportTicketMessages.authorRole,
        authorName: user.name,
        body: supportTicketMessages.body,
        internalNote: supportTicketMessages.internalNote,
        createdAt: supportTicketMessages.createdAt,
      })
      .from(supportTicketMessages)
      .leftJoin(user, eq(user.id, supportTicketMessages.authorUserId))
      .where(eq(supportTicketMessages.ticketId, ticketId))
      .orderBy(asc(supportTicketMessages.createdAt), asc(supportTicketMessages.id))
      .limit(200),
    isTicketLockedByAdmin(db, ticketId),
  ]);

  return {
    ...mapUserSummary(row.ticket),
    userId: row.ticket.userId,
    userName: row.userName,
    userEmail: row.userEmail,
    assignedAdminId: row.ticket.assignedAdminId,
    assignedAdminName: row.assignedAdminName,
    lockedByAdmin,
    messages: msgRows.map((msg) => ({
      id: msg.id,
      authorRole: msg.authorRole,
      authorName: msg.authorName,
      body: msg.body,
      internalNote: msg.internalNote,
      createdAt: msg.createdAt.toISOString(),
    })),
  };
}

export async function updateAdminTicket(
  adminUserId: string,
  ticketId: string,
  patch: z.infer<typeof adminUpdateTicketSchema>,
): Promise<AdminTicketDetail> {
  const db = getDatabase();
  await db.transaction(async (tx) => {
    const [ticket] = await tx
      .select()
      .from(supportTickets)
      .where(eq(supportTickets.id, ticketId))
      .for("update");

    if (!ticket) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }

    const now = new Date();
    const nextStatus = patch.status ?? ticket.status;
    const nextPriority = patch.priority ?? ticket.priority;
    const nextAssignedAdminId =
      patch.assign === "me"
        ? adminUserId
        : patch.assign === "unassign"
          ? null
          : ticket.assignedAdminId;

    await tx
      .update(supportTickets)
      .set({
        status: nextStatus,
        priority: nextPriority,
        assignedAdminId: nextAssignedAdminId,
        resolvedAt:
          nextStatus === "resolved"
            ? ticket.resolvedAt ?? now
            : nextStatus === "open" || nextStatus === "in_progress" || nextStatus === "waiting_user"
              ? null
              : ticket.resolvedAt,
        closedAt:
          nextStatus === "closed"
            ? ticket.closedAt ?? now
            : null,
        updatedAt: now,
      })
      .where(eq(supportTickets.id, ticket.id));

    const nextLocked =
      patch.lockReopen !== undefined
        ? patch.lockReopen
        : patch.status === "closed"
          ? true
          : patch.status !== undefined
            ? false
            : undefined;

    await recordConfigAudit(tx, {
      actorUserId: adminUserId,
      action: "support_ticket.updated",
      entityType: "support_ticket",
      entityId: ticket.id,
      before: {
        status: ticket.status,
        priority: ticket.priority,
        assignedAdminId: ticket.assignedAdminId,
      },
      after: {
        status: nextStatus,
        priority: nextPriority,
        assignedAdminId: nextAssignedAdminId,
      },
      ...(nextLocked !== undefined ? { extra: { lockedByAdmin: nextLocked } } : {}),
      summary: `${ticket.ticketNumber}: ${ticket.status} -> ${nextStatus}`,
    });
  });

  return getAdminTicketDetail(ticketId);
}

export async function replyToAdminTicket(
  adminUserId: string,
  ticketId: string,
  input: z.infer<typeof adminReplyTicketSchema>,
): Promise<AdminTicketDetail> {
  const db = getDatabase();
  await db.transaction(async (tx) => {
    const [ticket] = await tx
      .select()
      .from(supportTickets)
      .where(eq(supportTickets.id, ticketId))
      .for("update");

    if (!ticket) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }

    const now = new Date();
    await tx.insert(supportTicketMessages).values({
      ticketId: ticket.id,
      authorUserId: adminUserId,
      authorRole: "admin",
      body: input.body,
      internalNote: input.internalNote,
      createdAt: now,
    });

    if (input.internalNote) {
      const nextAssignedAdminId = ticket.assignedAdminId ?? adminUserId;
      await tx
        .update(supportTickets)
        .set({
          assignedAdminId: nextAssignedAdminId,
          updatedAt: now,
        })
        .where(eq(supportTickets.id, ticket.id));

      await recordConfigAudit(tx, {
        actorUserId: adminUserId,
        action: "support_ticket.internal_note",
        entityType: "support_ticket",
        entityId: ticket.id,
        before: { assignedAdminId: ticket.assignedAdminId },
        after: { assignedAdminId: nextAssignedAdminId, internalNote: true },
        summary: `Added internal note to ${ticket.ticketNumber}`,
      });
    } else {
      const nextStatus: SupportTicketStatus =
        input.nextStatus
        ?? (
          ticket.status === "open"
          || ticket.status === "in_progress"
          || ticket.status === "resolved"
          || ticket.status === "closed"
            ? "waiting_user"
            : ticket.status
        );

      await tx
        .update(supportTickets)
        .set({
          status: nextStatus,
          assignedAdminId: ticket.assignedAdminId ?? adminUserId,
          lastReplyRole: "admin",
          messageCount: sql`${supportTickets.messageCount} + 1`,
          lastMessageAt: now,
          resolvedAt: nextStatus === "resolved" ? ticket.resolvedAt ?? now : nextStatus === "closed" ? ticket.resolvedAt : null,
          closedAt: nextStatus === "closed" ? ticket.closedAt ?? now : null,
          updatedAt: now,
        })
        .where(eq(supportTickets.id, ticket.id));

      await recordConfigAudit(tx, {
        actorUserId: adminUserId,
        action: "support_ticket.replied",
        entityType: "support_ticket",
        entityId: ticket.id,
        after: { status: nextStatus },
        extra: { lockedByAdmin: nextStatus === "closed" },
        summary: `Replied to ${ticket.ticketNumber} (${nextStatus})`,
      });
    }
  });

  return getAdminTicketDetail(ticketId);
}
