import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { and, count, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { mcpTokens, user } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { isMaintenanceEnabled } from "@/lib/maintenance";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { mcpScopes, type McpScope } from "./types";

const MAX_ACTIVE_TOKENS = 10;
const MCP_REQUESTS_PER_MINUTE = 60;
const ENCRYPTED_PREFIX = "v1:";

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

export type McpSetupTokenItem = McpTokenSummary & {
  /**
   * Decrypted personal token value for the authenticated owner's Studio MCP setup auto-fill.
   * Always null for revoked, expired, or legacy pre-encryption tokens.
   */
  tokenValue: string | null;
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

function getTokenEncryptionKey(): Buffer | null {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret || secret.length < 16) return null;
  return createHash("sha256").update(`kisalora:mcp-token-v1:${secret}`).digest();
}

function encryptMcpToken(rawToken: string): string | null {
  const key = getTokenEncryptionKey();
  if (!key) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(rawToken, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENCRYPTED_PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

function decryptMcpToken(encoded: string | null | undefined): string | null {
  if (!encoded || !encoded.startsWith(ENCRYPTED_PREFIX)) return null;
  const key = getTokenEncryptionKey();
  if (!key) return null;
  const parts = encoded.slice(ENCRYPTED_PREFIX.length).split(":");
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0]!, "base64url");
    const tag = Buffer.from(parts[1]!, "base64url");
    const payload = Buffer.from(parts[2]!, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(payload), decipher.final()]).toString("utf8");
    return decrypted.startsWith("ksl_") ? decrypted : null;
  } catch {
    return null;
  }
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

/**
 * Loads the authenticated owner's tokens for the Studio MCP setup page,
 * decrypting active personal tokens so setup commands can auto-fill PERSONAL_TOKEN.
 */
export async function listMcpTokensForSetup(userId: string): Promise<McpSetupTokenItem[]> {
  const db = getDatabase();
  const now = Date.now();
  const rows = await db
    .select({
      id: mcpTokens.id,
      name: mcpTokens.name,
      tokenPrefix: mcpTokens.tokenPrefix,
      encryptedToken: mcpTokens.encryptedToken,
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

  return rows.map((row) => {
    const expired = row.expiresAt !== null && row.expiresAt.getTime() <= now;
    const isActive = row.revokedAt === null && !expired;
    return {
      id: row.id,
      name: row.name,
      tokenPrefix: row.tokenPrefix,
      scopes: row.scopes,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      tokenValue: isActive ? decryptMcpToken(row.encryptedToken) : null,
    };
  });
}

export async function createMcpToken(userId: string, rawInput: unknown) {
  const input = createMcpTokenInput.parse(rawInput);
  const db = getDatabase();
  const now = new Date();

  const secret = `ksl_${randomBytes(24).toString("base64url")}`;
  const tokenPrefix = secret.slice(0, 12);
  const tokenHash = hashToken(secret);
  const encryptedToken = encryptMcpToken(secret);
  const expiresAt = input.expiresInDays
    ? new Date(now.getTime() + input.expiresInDays * 24 * 60 * 60 * 1000)
    : null;

  const [created] = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`mcp-token:${userId}`}, 714209))`,
    );

    const [{ activeCount }] = await tx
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

    return tx
      .insert(mcpTokens)
      .values({
        userId,
        name: input.name,
        tokenPrefix,
        tokenHash,
        encryptedToken,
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
  const now = new Date();
  const [revoked] = await db
    .update(mcpTokens)
    .set({ revokedAt: now })
    .where(
      and(
        eq(mcpTokens.id, parsedId),
        eq(mcpTokens.userId, userId),
        isNull(mcpTokens.revokedAt),
      ),
    )
    .returning({ id: mcpTokens.id, revokedAt: mcpTokens.revokedAt });

  if (!revoked) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }
  return { id: revoked.id, revokedAt: revoked.revokedAt!.toISOString() };
}

export async function authenticateMcpBearer(authorizationHeader: string | null): Promise<McpAuthContext> {
  if (!authorizationHeader) {
    throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");
  }
  const match = /^Bearer\s+(ksl_[A-Za-z0-9_-]{20,128})$/.exec(authorizationHeader.trim());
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

  const maintenance = await isMaintenanceEnabled();
  if (!maintenance) {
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
  }

  return {
    tokenId: row.tokenId,
    userId: row.userId,
    scopes: row.scopes,
    locale: row.locale,
  };
}
