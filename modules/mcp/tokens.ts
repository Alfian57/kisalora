import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, count, desc, eq, gt, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { mcpTokens, user } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { mcpScopes, type McpScope } from "./types";

const MAX_ACTIVE_TOKENS = 10;
const MCP_REQUESTS_PER_MINUTE = 60;

export const createMcpTokenInput = z.strictObject({
  name: z.string().trim().min(2).max(80),
  scopes: z
    .array(z.enum(mcpScopes))
    .min(1)
    .max(mcpScopes.length)
    .transform((items) => [...new Set(items)]),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});

export type CreateMcpTokenInput = z.infer<typeof createMcpTokenInput>;

export type McpTokenSummary = {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: McpScope[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
};

export type McpAuthContext = {
  tokenId: string;
  userId: string;
  scopes: McpScope[];
  locale: "en" | "id";
};

function hashToken(raw: string) {
  return createHash("sha256").update(raw).digest("hex");
}

export function hasMcpScope(ctx: McpAuthContext, required: McpScope) {
  if (required === "read") {
    return ctx.scopes.includes("read") || ctx.scopes.includes("write") || ctx.scopes.includes("generate");
  }
  return ctx.scopes.includes(required);
}

export async function listMcpTokens(userId: string): Promise<McpTokenSummary[]> {
  const db = getDatabase();
  const rows = await db
    .select({
      id: mcpTokens.id,
      name: mcpTokens.name,
      tokenPrefix: mcpTokens.tokenPrefix,
      scopes: mcpTokens.scopes,
      expiresAt: mcpTokens.expiresAt,
      lastUsedAt: mcpTokens.lastUsedAt,
      revokedAt: mcpTokens.revokedAt,
      createdAt: mcpTokens.createdAt,
    })
    .from(mcpTokens)
    .where(eq(mcpTokens.userId, userId))
    .orderBy(desc(mcpTokens.createdAt))
    .limit(50);

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    tokenPrefix: row.tokenPrefix,
    scopes: row.scopes,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function createMcpToken(userId: string, rawInput: unknown) {
  const input = createMcpTokenInput.parse(rawInput);
  const db = getDatabase();
  const now = new Date();

  const [{ activeCount }] = await db
    .select({ activeCount: count() })
    .from(mcpTokens)
    .where(
      and(
        eq(mcpTokens.userId, userId),
        isNull(mcpTokens.revokedAt),
        or(isNull(mcpTokens.expiresAt), gt(mcpTokens.expiresAt, now)),
      ),
    );
  if (activeCount >= MAX_ACTIVE_TOKENS) {
    throw new ApiError(409, "TOKEN_LIMIT_REACHED", "errors.planLimit");
  }

  const secret = `ksl_${randomBytes(24).toString("base64url")}`;
  const tokenPrefix = secret.slice(0, 12);
  const tokenHash = hashToken(secret);
  const expiresAt = input.expiresInDays
    ? new Date(now.getTime() + input.expiresInDays * 24 * 60 * 60 * 1000)
    : null;

  const [created] = await db
    .insert(mcpTokens)
    .values({
      userId,
      name: input.name,
      tokenPrefix,
      tokenHash,
      scopes: input.scopes,
      expiresAt,
    })
    .returning({
      id: mcpTokens.id,
      name: mcpTokens.name,
      tokenPrefix: mcpTokens.tokenPrefix,
      scopes: mcpTokens.scopes,
      expiresAt: mcpTokens.expiresAt,
      lastUsedAt: mcpTokens.lastUsedAt,
      revokedAt: mcpTokens.revokedAt,
      createdAt: mcpTokens.createdAt,
    });

  return {
    token: secret,
    summary: {
      id: created!.id,
      name: created!.name,
      tokenPrefix: created!.tokenPrefix,
      scopes: created!.scopes,
      expiresAt: created!.expiresAt?.toISOString() ?? null,
      lastUsedAt: created!.lastUsedAt?.toISOString() ?? null,
      revokedAt: created!.revokedAt?.toISOString() ?? null,
      createdAt: created!.createdAt.toISOString(),
    } satisfies McpTokenSummary,
  };
}

export async function revokeMcpToken(userId: string, tokenId: string) {
  const parsedId = z.uuid().parse(tokenId);
  const db = getDatabase();
  const [updated] = await db
    .update(mcpTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(mcpTokens.id, parsedId), eq(mcpTokens.userId, userId), isNull(mcpTokens.revokedAt)))
    .returning({ id: mcpTokens.id, revokedAt: mcpTokens.revokedAt });

  if (!updated) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }
  return { id: updated.id, revokedAt: updated.revokedAt?.toISOString() ?? null };
}

export async function authenticateMcpBearer(authorizationHeader: string | null): Promise<McpAuthContext> {
  if (!authorizationHeader) {
    throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");
  }
  const match = /^Bearer\s+(ksl_[A-Za-z0-9_-]{20,})$/.exec(authorizationHeader.trim());
  if (!match) {
    throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");
  }

  const rawToken = match[1];
  const tokenHash = hashToken(rawToken);
  const db = getDatabase();
  const now = new Date();

  const [row] = await db
    .select({
      tokenId: mcpTokens.id,
      userId: mcpTokens.userId,
      scopes: mcpTokens.scopes,
      lastUsedAt: mcpTokens.lastUsedAt,
      role: user.role,
      emailVerified: user.emailVerified,
      mustChangePassword: user.mustChangePassword,
      locale: user.locale,
    })
    .from(mcpTokens)
    .innerJoin(user, eq(user.id, mcpTokens.userId))
    .where(
      and(
        eq(mcpTokens.tokenHash, tokenHash),
        isNull(mcpTokens.revokedAt),
        or(isNull(mcpTokens.expiresAt), gt(mcpTokens.expiresAt, now)),
      ),
    )
    .limit(1);

  if (!row || !row.emailVerified || row.role !== "user") {
    throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");
  }
  if (row.mustChangePassword) {
    throw new ApiError(403, "PASSWORD_CHANGE_REQUIRED", "passwordChange.required");
  }

  await enforceDbRateLimit({
    key: `mcp:${row.tokenId}`,
    max: MCP_REQUESTS_PER_MINUTE,
    windowSeconds: 60,
  });

  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 60_000) {
    await db
      .update(mcpTokens)
      .set({ lastUsedAt: now })
      .where(eq(mcpTokens.id, row.tokenId));
  }

  return {
    tokenId: row.tokenId,
    userId: row.userId,
    scopes: row.scopes,
    locale: row.locale,
  };
}
