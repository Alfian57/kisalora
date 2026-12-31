import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, ilike, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  supportChatMessages,
  supportChatMessageStatuses,
  supportChatSessions,
  user,
  type SupportChatMessageStatus,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import type { LlmProviderMode } from "@/modules/generation/providers/llm";
import { getSupportChatSettings } from "./settings";

export const SUPPORT_CHAT_COOKIE_NAME = "kisalora_support_sid";

export function hashSupportToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function hashVisitorIp(clientIp?: string | null): string {
  return createHash("sha256")
    .update(clientIp?.trim() || "unknown-guest")
    .digest("hex")
    .slice(0, 16);
}

export function generateSupportSessionToken(): string {
  return randomBytes(24).toString("base64url");
}

export function readCookieFromRequest(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const value = part.slice(idx + 1).trim();
      if (!value) return null;
      try {
        return decodeURIComponent(value);
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function buildSupportSessionCookieHeader(token: string, maxAgeSeconds = 604_800): string {
  const appUrl = process.env.APP_URL?.trim() ?? "";
  const secure = appUrl.startsWith("https:") || (process.env.NODE_ENV === "production" && !appUrl.startsWith("http://"));
  return `${SUPPORT_CHAT_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
}

export async function getActiveSupportSessionHistory({
  userId,
  rawSessionToken,
}: {
  userId?: string | null;
  rawSessionToken?: string | null;
}): Promise<{
  sessionId: string | null;
  messages: Array<{
    id: string;
    role: "user" | "assistant";
    content: string;
    sources?: Array<{ title: string; href?: string }>;
  }>;
}> {
  const db = getDatabase();
  const tokenHash = rawSessionToken ? hashSupportToken(rawSessionToken) : null;

  let sessionRow: { id: string } | undefined;
  if (userId) {
    const [byUser] = await db
      .select({ id: supportChatSessions.id })
      .from(supportChatSessions)
      .where(and(eq(supportChatSessions.userId, userId), isNull(supportChatSessions.archivedAt)))
      .orderBy(desc(supportChatSessions.lastMessageAt))
      .limit(1);
    sessionRow = byUser;
  }
  if (!sessionRow && tokenHash) {
    const [byToken] = await db
      .select({ id: supportChatSessions.id })
      .from(supportChatSessions)
      .where(and(
        eq(supportChatSessions.sessionTokenHash, tokenHash),
        isNull(supportChatSessions.userId),
        isNull(supportChatSessions.archivedAt),
      ))
      .limit(1);
    sessionRow = byToken;
  }

  if (!sessionRow) {
    return { sessionId: null, messages: [] };
  }

  const rows = await db
    .select({
      id: supportChatMessages.id,
      role: supportChatMessages.role,
      content: supportChatMessages.content,
      sources: supportChatMessages.sources,
    })
    .from(supportChatMessages)
    .where(eq(supportChatMessages.sessionId, sessionRow.id))
    .orderBy(asc(supportChatMessages.createdAt), asc(supportChatMessages.id))
    .limit(40);

  return {
    sessionId: sessionRow.id,
    messages: rows.map((row) => ({
      id: row.id,
      role: row.role === "user" ? "user" : "assistant",
      content: row.content,
      sources: Array.isArray(row.sources) && row.sources.length > 0 ? row.sources : undefined,
    })),
  };
}

export async function archiveActiveSupportSession({
  userId,
  rawSessionToken,
}: {
  userId?: string | null;
  rawSessionToken?: string | null;
}) {
  const db = getDatabase();
  const now = new Date();
  const tokenHash = rawSessionToken ? hashSupportToken(rawSessionToken) : null;

  if (userId) {
    await db
      .update(supportChatSessions)
      .set({ archivedAt: now })
      .where(and(eq(supportChatSessions.userId, userId), isNull(supportChatSessions.archivedAt)));
  }
  if (tokenHash) {
    await db
      .update(supportChatSessions)
      .set({ archivedAt: now })
      .where(and(
        eq(supportChatSessions.sessionTokenHash, tokenHash),
        isNull(supportChatSessions.userId),
        isNull(supportChatSessions.archivedAt),
      ));
  }
}

export async function recordSupportChatExchange(input: {
  userId?: string | null;
  rawSessionToken?: string | null;
  clientIp?: string | null;
  locale: "en" | "id";
  userMessage: string;
  assistantReply: string;
  sources: Array<{ title: string; href?: string }>;
  status: SupportChatMessageStatus;
  responseMode: "mock" | "rag_only" | "live";
  modelUsed: string;
  latencyMs: number;
}): Promise<{ sessionId: string; newSessionToken: string | null }> {
  const db = getDatabase();
  const visitorHash = hashVisitorIp(input.clientIp);
  const existingTokenHash = input.rawSessionToken ? hashSupportToken(input.rawSessionToken) : null;
  const isBlocked = input.status !== "answered";
  const now = new Date();

  let newSessionToken: string | null = null;
  let sessionId = "";

  await db.transaction(async (tx) => {
    let existing: { id: string; userId: string | null } | undefined;

    if (input.userId) {
      const [byUser] = await tx
        .select({ id: supportChatSessions.id, userId: supportChatSessions.userId })
        .from(supportChatSessions)
        .where(and(eq(supportChatSessions.userId, input.userId), isNull(supportChatSessions.archivedAt)))
        .orderBy(desc(supportChatSessions.lastMessageAt))
        .limit(1);
      existing = byUser;
    }

    if (!existing && existingTokenHash) {
      const [byToken] = await tx
        .select({ id: supportChatSessions.id, userId: supportChatSessions.userId })
        .from(supportChatSessions)
        .where(and(
          eq(supportChatSessions.sessionTokenHash, existingTokenHash),
          isNull(supportChatSessions.userId),
          isNull(supportChatSessions.archivedAt),
        ))
        .limit(1);
      existing = byToken;
    }

    if (!existing) {
      // Always mint a fresh server-generated session token for new sessions to prevent session fixation.
      newSessionToken = generateSupportSessionToken();
      const tokenHashToInsert = hashSupportToken(newSessionToken);
      const [created] = await tx
        .insert(supportChatSessions)
        .values({
          sessionTokenHash: tokenHashToInsert,
          userId: input.userId ?? null,
          visitorHash,
          locale: input.locale,
          messageCount: 2,
          blockedCount: isBlocked ? 1 : 0,
          lastModelUsed: input.modelUsed.slice(0, 120),
          lastMessageAt: now,
        })
        .returning({ id: supportChatSessions.id });
      sessionId = created!.id;
    } else {
      sessionId = existing.id;
      await tx
        .update(supportChatSessions)
        .set({
          userId: existing.userId ?? input.userId ?? null,
          locale: input.locale,
          messageCount: sql`${supportChatSessions.messageCount} + 2`,
          blockedCount: isBlocked ? sql`${supportChatSessions.blockedCount} + 1` : supportChatSessions.blockedCount,
          lastModelUsed: input.modelUsed.slice(0, 120),
          lastMessageAt: now,
        })
        .where(eq(supportChatSessions.id, sessionId));
    }

    const userTimestamp = now;
    const assistantTimestamp = new Date(now.getTime() + 1);

    await tx.insert(supportChatMessages).values([
      {
        sessionId,
        role: "user",
        content: input.userMessage.slice(0, 1000),
        detectedLocale: input.locale,
        status: input.status,
        responseMode: input.responseMode,
        modelUsed: input.modelUsed.slice(0, 120),
        sources: [],
        latencyMs: 0,
        createdAt: userTimestamp,
      },
      {
        sessionId,
        role: "assistant",
        content: input.assistantReply.slice(0, 2000),
        detectedLocale: input.locale,
        status: input.status,
        responseMode: input.responseMode,
        modelUsed: input.modelUsed.slice(0, 120),
        sources: input.sources,
        latencyMs: Math.max(0, Math.round(input.latencyMs)),
        createdAt: assistantTimestamp,
      },
    ]);
  });

  return { sessionId, newSessionToken };
}

export const supportChatLogFilterSchema = z.object({
  status: z.enum(["all", ...supportChatMessageStatuses]).default("all"),
  locale: z.enum(["all", "en", "id"]).default("all"),
  actorType: z.enum(["all", "authenticated", "guest"]).default("all"),
  q: z.string().trim().max(120).optional(),
  cursor: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type SupportChatLogFilters = z.infer<typeof supportChatLogFilterSchema>;

export type SupportChatMetrics = {
  totalSessions: number;
  sessions24h: number;
  totalUserTurns: number;
  userTurns24h: number;
  blockedTurns: number;
  blockedOffTopic: number;
  blockedInjection: number;
  blockedSpam: number;
  outOfScope: number;
  liveTurns: number;
  localTurns: number;
  activeSettingLabel: string;
  llmProviderMode: LlmProviderMode;
};

export async function getSupportChatMetrics(): Promise<SupportChatMetrics> {
  const db = getDatabase();
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [sessionStats, messageStats, chatSettings] = await Promise.all([
    db.execute<{ total: string; last_24h: string }>(sql`
      SELECT
        count(*)::text AS total,
        count(*) FILTER (WHERE last_message_at >= ${since24h})::text AS last_24h
      FROM support_chat_sessions
    `),
    db.execute<{
      total: string;
      last_24h: string;
      blocked: string;
      off_topic: string;
      injection: string;
      spam: string;
      out_of_scope: string;
      live_turns: string;
    }>(sql`
      SELECT
        count(*)::text AS total,
        count(*) FILTER (WHERE created_at >= ${since24h})::text AS last_24h,
        count(*) FILTER (WHERE status IN ('blocked_off_topic', 'blocked_injection', 'blocked_spam', 'rate_limited'))::text AS blocked,
        count(*) FILTER (WHERE status = 'blocked_off_topic')::text AS off_topic,
        count(*) FILTER (WHERE status = 'blocked_injection')::text AS injection,
        count(*) FILTER (WHERE status = 'blocked_spam')::text AS spam,
        count(*) FILTER (WHERE status = 'out_of_scope')::text AS out_of_scope,
        count(*) FILTER (WHERE response_mode = 'live')::text AS live_turns
      FROM support_chat_messages
      WHERE role = 'assistant'
    `),
    getSupportChatSettings(),
  ]);

  const sRow = sessionStats.rows[0];
  const mRow = messageStats.rows[0];
  const totalUserTurns = Number(mRow?.total ?? 0);
  const liveTurns = Number(mRow?.live_turns ?? 0);

  const effectiveRuntime = chatSettings.effectiveRuntime;
  const activeSettingLabel = effectiveRuntime
    ? effectiveRuntime.mode === "rag_only"
      ? effectiveRuntime.fallbackFromModelCode
        ? "RAG-only (fallback)"
        : "RAG-only"
      : effectiveRuntime.fallbackFromModelCode
        ? `${effectiveRuntime.modelCode ?? "llm-qwen-flash"} (fallback)`
        : effectiveRuntime.modelCode ?? chatSettings.settings.modelCode ?? "llm-qwen-flash"
    : chatSettings.settings.mode === "rag_only"
      ? "RAG-only"
      : chatSettings.settings.modelCode ?? "llm-qwen-flash";

  return {
    totalSessions: Number(sRow?.total ?? 0),
    sessions24h: Number(sRow?.last_24h ?? 0),
    totalUserTurns,
    userTurns24h: Number(mRow?.last_24h ?? 0),
    blockedTurns: Number(mRow?.blocked ?? 0),
    blockedOffTopic: Number(mRow?.off_topic ?? 0),
    blockedInjection: Number(mRow?.injection ?? 0),
    blockedSpam: Number(mRow?.spam ?? 0),
    outOfScope: Number(mRow?.out_of_scope ?? 0),
    liveTurns,
    localTurns: Math.max(0, totalUserTurns - liveTurns),
    activeSettingLabel,
    llmProviderMode: chatSettings.llmProviderMode,
  };
}

export type AdminSupportSessionItem = {
  id: string;
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  visitorHash: string;
  locale: string;
  messageCount: number;
  blockedCount: number;
  lastModelUsed: string;
  lastMessageAt: string;
  createdAt: string;
  lastUserPreview: string;
  lastStatus: SupportChatMessageStatus;
};

export async function listSupportChatSessions(
  filters: SupportChatLogFilters,
): Promise<{ items: AdminSupportSessionItem[]; nextCursor: string | null; total: number; page: number; totalPages: number; limit: number }> {
  const db = getDatabase();
  const pattern = filters.q ? `%${filters.q.replace(/[\\%_]/g, "\\$&")}%` : null;
  const baseWhere = and(
    filters.locale !== "all" ? eq(supportChatSessions.locale, filters.locale) : undefined,
    filters.actorType === "authenticated"
      ? isNotNull(supportChatSessions.userId)
      : filters.actorType === "guest"
        ? isNull(supportChatSessions.userId)
        : undefined,
    filters.status !== "all"
      ? sql`EXISTS (
          SELECT 1 FROM support_chat_messages sm
          WHERE sm.session_id = ${supportChatSessions.id}
            AND sm.role = 'assistant'
            AND sm.status = ${filters.status}
        )`
      : undefined,
    pattern
      ? or(
          ilike(user.name, pattern),
          ilike(user.email, pattern),
          ilike(supportChatSessions.visitorHash, pattern),
          ilike(supportChatSessions.lastModelUsed, pattern),
          sql`EXISTS (
            SELECT 1 FROM support_chat_messages sm
            WHERE sm.session_id = ${supportChatSessions.id}
              AND sm.content ILIKE ${pattern}
          )`,
        )
      : undefined,
  );
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(supportChatSessions)
    .leftJoin(user, eq(user.id, supportChatSessions.userId))
    .where(baseWhere);
  const totalPages = Math.max(1, Math.ceil(total / filters.limit));
  const useCursor = Boolean(filters.cursor && !filters.page);
  const currentPage = useCursor ? 1 : Math.min(Math.max(1, filters.page ?? 1), totalPages);
  const offset = useCursor ? 0 : (currentPage - 1) * filters.limit;

  const rows = await db
    .select({
      id: supportChatSessions.id,
      userId: supportChatSessions.userId,
      userName: user.name,
      userEmail: user.email,
      visitorHash: supportChatSessions.visitorHash,
      locale: supportChatSessions.locale,
      messageCount: supportChatSessions.messageCount,
      blockedCount: supportChatSessions.blockedCount,
      lastModelUsed: supportChatSessions.lastModelUsed,
      lastMessageAt: supportChatSessions.lastMessageAt,
      createdAt: supportChatSessions.createdAt,
      lastUserPreview: sql<string>`COALESCE((
        SELECT m.content FROM support_chat_messages m
        WHERE m.session_id = ${supportChatSessions.id} AND m.role = 'user'
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT 1
      ), '')`,
      lastStatus: sql<SupportChatMessageStatus>`COALESCE((
        SELECT m.status FROM support_chat_messages m
        WHERE m.session_id = ${supportChatSessions.id} AND m.role = 'assistant'
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT 1
      ), 'answered')`,
    })
    .from(supportChatSessions)
    .leftJoin(user, eq(user.id, supportChatSessions.userId))
    .where(
      and(
        baseWhere,
        useCursor && filters.cursor
          ? sql`(${supportChatSessions.lastMessageAt}, ${supportChatSessions.id}) < (
              SELECT last_message_at, id FROM support_chat_sessions WHERE id = ${filters.cursor}
            )`
          : undefined,
      ),
    )
    .orderBy(desc(supportChatSessions.lastMessageAt), desc(supportChatSessions.id))
    .limit(filters.limit + 1)
    .offset(offset);

  const items: AdminSupportSessionItem[] = rows.slice(0, filters.limit).map((r) => ({
    id: r.id,
    userId: r.userId,
    userName: r.userName,
    userEmail: r.userEmail,
    visitorHash: r.visitorHash,
    locale: r.locale,
    messageCount: r.messageCount,
    blockedCount: r.blockedCount,
    lastModelUsed: r.lastModelUsed,
    lastMessageAt: r.lastMessageAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
    lastUserPreview: r.lastUserPreview.slice(0, 140),
    lastStatus: r.lastStatus,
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

export type AdminSupportSessionTranscript = {
  session: {
    id: string;
    userId: string | null;
    userName: string | null;
    userEmail: string | null;
    visitorHash: string;
    locale: string;
    messageCount: number;
    blockedCount: number;
    lastModelUsed: string;
    archivedAt: string | null;
    lastMessageAt: string;
    createdAt: string;
  };
  messages: Array<{
    id: string;
    role: "user" | "assistant";
    content: string;
    detectedLocale: string;
    status: SupportChatMessageStatus;
    responseMode: string;
    modelUsed: string;
    sources: Array<{ title: string; href?: string }>;
    latencyMs: number;
    createdAt: string;
  }>;
};

export async function getSupportChatSessionTranscript(
  sessionId: string,
): Promise<AdminSupportSessionTranscript> {
  const db = getDatabase();
  const [sessionRow] = await db
    .select({
      id: supportChatSessions.id,
      userId: supportChatSessions.userId,
      userName: user.name,
      userEmail: user.email,
      visitorHash: supportChatSessions.visitorHash,
      locale: supportChatSessions.locale,
      messageCount: supportChatSessions.messageCount,
      blockedCount: supportChatSessions.blockedCount,
      lastModelUsed: supportChatSessions.lastModelUsed,
      archivedAt: supportChatSessions.archivedAt,
      lastMessageAt: supportChatSessions.lastMessageAt,
      createdAt: supportChatSessions.createdAt,
    })
    .from(supportChatSessions)
    .leftJoin(user, eq(user.id, supportChatSessions.userId))
    .where(eq(supportChatSessions.id, sessionId));

  if (!sessionRow) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }

  const msgs = await db
    .select()
    .from(supportChatMessages)
    .where(eq(supportChatMessages.sessionId, sessionId))
    .orderBy(asc(supportChatMessages.createdAt), asc(supportChatMessages.id))
    .limit(200);

  return {
    session: {
      ...sessionRow,
      archivedAt: sessionRow.archivedAt ? sessionRow.archivedAt.toISOString() : null,
      lastMessageAt: sessionRow.lastMessageAt.toISOString(),
      createdAt: sessionRow.createdAt.toISOString(),
    },
    messages: msgs.map((m) => ({
      id: m.id,
      role: m.role === "user" ? "user" : "assistant",
      content: m.content,
      detectedLocale: m.detectedLocale,
      status: m.status,
      responseMode: m.responseMode,
      modelUsed: m.modelUsed,
      sources: Array.isArray(m.sources) ? m.sources : [],
      latencyMs: m.latencyMs,
      createdAt: m.createdAt.toISOString(),
    })),
  };
}
