import busboy from "busboy";
import { randomInt, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { and, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import sharp from "sharp";
import type { Database } from "@/db/connect";
import { creatorProfiles, organizationMembers, universeMembers, universes, user } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { notActivelyBanned } from "@/modules/account/ban-predicate";
import { syncBetterAuthUserSessions } from "@/lib/auth/better-auth-storage";
import { invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { shouldUseLocalAccelRedirect } from "@/lib/config";
import { fetchSafePublicHttps } from "@/lib/net/ssrf";
import {
  DEFAULT_ADMIN_AVATAR_KEY,
  DEFAULT_USER_AVATAR_KEYS,
  defaultAvatarToken,
  defaultAvatarUrl,
  parseDefaultAvatarKey,
} from "./defaults";
import { getAssetStorage, userAvatarObjectKey } from "./storage-adapter";

const MAX_AVATAR_UPLOAD_BYTES = 5_000_000;
const AVATAR_SIZE = 512;
const AVATAR_PREFIX = "avatar:";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseAvatarId(image: string | null | undefined): string | null {
  if (!image || !image.startsWith(AVATAR_PREFIX)) return null;
  const id = image.slice(AVATAR_PREFIX.length);
  return uuidPattern.test(id) ? id.toLowerCase() : null;
}

export function pickRandomDefaultAvatar(
  role: "user" | "admin" = "user",
  excludeImage?: string | null,
): string {
  if (role === "admin") {
    return defaultAvatarToken(DEFAULT_ADMIN_AVATAR_KEY);
  }
  const excludedKey = parseDefaultAvatarKey(excludeImage);
  const candidates = excludedKey
    ? DEFAULT_USER_AVATAR_KEYS.filter((key) => key !== excludedKey)
    : DEFAULT_USER_AVATAR_KEYS;
  const pool = candidates.length > 0 ? candidates : DEFAULT_USER_AVATAR_KEYS;
  return defaultAvatarToken(pool[randomInt(pool.length)]!);
}

export function userAvatarUrl(userId: string, image: string | null | undefined): string | null {
  const avatarId = parseAvatarId(image);
  if (avatarId) {
    return `/api/v1/users/${encodeURIComponent(userId.toLowerCase())}/avatar?v=${encodeURIComponent(avatarId)}`;
  }
  const defaultKey = parseDefaultAvatarKey(image);
  if (defaultKey) {
    return defaultAvatarUrl(defaultKey);
  }
  return null;
}

async function readMultipartImage(request: Request): Promise<Buffer> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "errors.validation");
  }
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_AVATAR_UPLOAD_BYTES + 65_536) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.payloadTooLarge");
  }
  if (!request.body) {
    throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  }

  return new Promise<Buffer>((resolve, reject) => {
    let parser: ReturnType<typeof busboy>;
    try {
      parser = busboy({
        headers: { "content-type": contentType },
        limits: { files: 1, fileSize: MAX_AVATAR_UPLOAD_BYTES, fields: 4 },
      });
    } catch {
      reject(new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "errors.validation"));
      return;
    }
    const source = Readable.fromWeb(request.body as unknown as Parameters<typeof Readable.fromWeb>[0]);
    const chunks: Buffer[] = [];
    let bytes = 0;
    let fileSeen = false;
    let failed = false;

    const onAbort = () => fail(new ApiError(400, "INVALID_IMAGE", "errors.invalidImage"));
    const timer = setTimeout(() => fail(new ApiError(408, "REQUEST_TIMEOUT", "errors.validation")), 30_000);
    const cleanup = () => {
      clearTimeout(timer);
      request.signal.removeEventListener("abort", onAbort);
    };

    const fail = (error: ApiError) => {
      if (failed) return;
      failed = true;
      cleanup();
      source.unpipe(parser);
      source.destroy();
      parser.destroy();
      reject(error);
    };

    request.signal.addEventListener("abort", onAbort, { once: true });
    if (request.signal.aborted) {
      onAbort();
      return;
    }

    source.on("error", () => fail(new ApiError(400, "INVALID_IMAGE", "errors.invalidImage")));

    parser.on("file", (fieldName, stream) => {
      if (fieldName !== "file" && fieldName !== "avatar") {
        stream.resume();
        return;
      }
      fileSeen = true;
      stream.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_AVATAR_UPLOAD_BYTES) {
          stream.resume();
          fail(new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.payloadTooLarge"));
          return;
        }
        chunks.push(chunk);
      });
      stream.on("limit", () => fail(new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.payloadTooLarge")));
      stream.on("error", () => fail(new ApiError(400, "INVALID_IMAGE", "errors.invalidImage")));
    });

    parser.on("error", () => fail(new ApiError(400, "INVALID_IMAGE", "errors.invalidImage")));
    parser.on("finish", () => {
      if (failed) return;
      if (!fileSeen || bytes === 0) {
        fail(new ApiError(400, "INVALID_IMAGE", "errors.invalidImage"));
        return;
      }
      cleanup();
      resolve(Buffer.concat(chunks));
    });

    source.pipe(parser);
  });
}

async function storeNormalizedAvatarBuffer(db: Database, userId: string, raw: Buffer) {
  const normalizedUserId = userId.toLowerCase();
  let output: Buffer;
  try {
    const meta = await sharp(raw, { limitInputPixels: 24_000_000, failOn: "warning" }).metadata();
    if (!meta.width || !meta.height || !["png", "jpeg", "webp"].includes(meta.format ?? "")) {
      throw new ApiError(400, "INVALID_IMAGE", "errors.invalidImage");
    }
    output = await sharp(raw, { limitInputPixels: 24_000_000, failOn: "error" })
      .rotate()
      .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: "cover", position: "center" })
      .webp({ quality: 88 })
      .toBuffer();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "INVALID_IMAGE", "errors.invalidImage");
  }

  const avatarId = randomUUID();
  const storage = getAssetStorage();
  const objectKey = userAvatarObjectKey(normalizedUserId, avatarId);
  await storage.putBuffer(objectKey, output, "image/webp");

  let previousImage: string | null = null;
  const nextImage = `${AVATAR_PREFIX}${avatarId}`;
  const updatedAt = new Date();
  try {
    await db.transaction(async (tx) => {
      const [previous] = await tx
        .select({ image: user.image })
        .from(user)
        .where(eq(user.id, normalizedUserId))
        .for("update");
      previousImage = previous?.image ?? null;
      await tx
        .update(user)
        .set({ image: nextImage, updatedAt })
        .where(eq(user.id, normalizedUserId));
    });
  } catch (error) {
    await storage.delete(objectKey).catch(() => undefined);
    throw error;
  }

  await syncBetterAuthUserSessions(normalizedUserId, {
    image: nextImage,
    updatedAt: updatedAt.toISOString(),
  }).catch(() => undefined);

  const oldId = parseAvatarId(previousImage);
  if (oldId && oldId !== avatarId) {
    await storage.delete(userAvatarObjectKey(normalizedUserId, oldId)).catch(() => undefined);
  }

  const [profile] = await db
    .select({ slug: creatorProfiles.slug })
    .from(creatorProfiles)
    .where(eq(creatorProfiles.ownerUserId, normalizedUserId))
    .limit(1);
  if (profile?.slug) {
    await invalidateCacheTags([CacheTag.portfolioCreator(profile.slug)], { revalidateNext: true }).catch(() => undefined);
  }

  return {
    avatarId,
    avatarUrl: `/api/v1/users/${encodeURIComponent(normalizedUserId)}/avatar?v=${encodeURIComponent(avatarId)}`,
    bytes: output.length,
  };
}

export async function uploadUserAvatar(db: Database, userId: string, request: Request) {
  const raw = await readMultipartImage(request);
  return storeNormalizedAvatarBuffer(db, userId, raw);
}

/**
 * Safely imports a Google OAuth profile photo into private WebP storage.
 * Enforces HTTPS + DNS SSRF validation against googleusercontent.com and byte cap.
 */
export async function importExternalUserAvatar(db: Database, userId: string, imageUrl: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetchSafePublicHttps(imageUrl, ["googleusercontent.com"], {
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const len = Number(res.headers.get("content-length"));
    if (Number.isFinite(len) && len > MAX_AVATAR_UPLOAD_BYTES) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_AVATAR_UPLOAD_BYTES) return null;
    return await storeNormalizedAvatarBuffer(db, userId, buf);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function deleteUserAvatar(db: Database, userId: string) {
  const normalizedUserId = userId.toLowerCase();
  let previousImage: string | null = null;
  let nextImage: string | null = null;

  const updatedAt = new Date();
  await db.transaction(async (tx) => {
    const [previous] = await tx
      .select({ image: user.image, role: user.role })
      .from(user)
      .where(eq(user.id, normalizedUserId))
      .for("update");
    if (!previous) return;
    previousImage = previous.image ?? null;
    const role = previous.role === "admin" ? "admin" : "user";
    nextImage = pickRandomDefaultAvatar(role, previousImage);
    await tx
      .update(user)
      .set({ image: nextImage, updatedAt })
      .where(eq(user.id, normalizedUserId));
  });

  if (nextImage !== null) {
    await syncBetterAuthUserSessions(normalizedUserId, {
      image: nextImage,
      updatedAt: updatedAt.toISOString(),
    }).catch(() => undefined);
  }

  const oldId = parseAvatarId(previousImage);
  if (oldId) {
    await getAssetStorage().delete(userAvatarObjectKey(normalizedUserId, oldId)).catch(() => undefined);
  }
  const [profile] = await db
    .select({ slug: creatorProfiles.slug })
    .from(creatorProfiles)
    .where(eq(creatorProfiles.ownerUserId, normalizedUserId))
    .limit(1);
  if (profile?.slug) {
    await invalidateCacheTags([CacheTag.portfolioCreator(profile.slug)], { revalidateNext: true }).catch(() => undefined);
  }
  return { deleted: true, avatarUrl: userAvatarUrl(normalizedUserId, nextImage) };
}

export async function canReadUserAvatar(
  db: Database,
  viewer: { id: string; role: "user" | "admin" } | null,
  targetUserId: string,
): Promise<boolean> {
  if (!uuidPattern.test(targetUserId)) return false;
  const normalizedTargetId = targetUserId.toLowerCase();
  if (viewer && (viewer.id.toLowerCase() === normalizedTargetId || viewer.role === "admin")) return true;

  const [publicProfile] = await db
    .select({ id: creatorProfiles.id })
    .from(creatorProfiles)
    .innerJoin(user, eq(user.id, creatorProfiles.ownerUserId))
    .where(and(
      eq(creatorProfiles.ownerUserId, normalizedTargetId),
      eq(creatorProfiles.isPublic, true),
      isNull(user.deletedAt),
      notActivelyBanned(creatorProfiles.ownerUserId),
    ))
    .limit(1);
  if (publicProfile) return true;

  if (!viewer) return false;

  // Check if viewer and target share a universe as owner/collaborator
  const [sharedAsOwner] = await db
    .select({ id: universes.id })
    .from(universes)
    .innerJoin(universeMembers, eq(universeMembers.universeId, universes.id))
    .where(
      and(
        eq(universes.ownerUserId, viewer.id),
        eq(universeMembers.userId, normalizedTargetId),
        isNull(universes.deletedAt),
      ),
    )
    .limit(1);
  if (sharedAsOwner) return true;

  const [sharedAsMember] = await db
    .select({ id: universes.id })
    .from(universes)
    .innerJoin(universeMembers, eq(universeMembers.universeId, universes.id))
    .where(
      and(
        eq(universes.ownerUserId, normalizedTargetId),
        eq(universeMembers.userId, viewer.id),
        isNull(universes.deletedAt),
      ),
    )
    .limit(1);
  if (sharedAsMember) return true;

  // Check if viewer and target are co-collaborators on the same universe
  const peerMembers = alias(universeMembers, "peer_universe_members");
  const [sharedAsPeers] = await db
    .select({ universeId: universeMembers.universeId })
    .from(universeMembers)
    .innerJoin(peerMembers, eq(peerMembers.universeId, universeMembers.universeId))
    .innerJoin(universes, eq(universes.id, universeMembers.universeId))
    .where(
      and(
        eq(universeMembers.userId, viewer.id),
        eq(peerMembers.userId, normalizedTargetId),
        isNull(universes.deletedAt),
      ),
    )
    .limit(1);
  if (sharedAsPeers) return true;

  // Check if viewer and target belong to the same team organization
  const peerOrgMembers = alias(organizationMembers, "peer_organization_members");
  const [sharedInOrg] = await db
    .select({ organizationId: organizationMembers.organizationId })
    .from(organizationMembers)
    .innerJoin(peerOrgMembers, eq(peerOrgMembers.organizationId, organizationMembers.organizationId))
    .where(
      and(
        eq(organizationMembers.userId, viewer.id),
        eq(peerOrgMembers.userId, normalizedTargetId),
      ),
    )
    .limit(1);
  return Boolean(sharedInOrg);
}

export async function serveUserAvatar(
  db: Database,
  viewer: { id: string; role: "user" | "admin" } | null,
  targetUserId: string,
): Promise<Response> {
  if (!(await canReadUserAvatar(db, viewer, targetUserId))) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }
  const normalizedTargetId = targetUserId.toLowerCase();
  const [target] = await db
    .select({ image: user.image })
    .from(user)
    .where(and(eq(user.id, normalizedTargetId), isNull(user.deletedAt)))
    .limit(1);
  const avatarId = parseAvatarId(target?.image);
  if (!avatarId) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }

  const headers = new Headers({
    "Content-Type": "image/webp",
    "Cache-Control": "private, max-age=3600",
    ETag: `"${avatarId}"`,
    "X-Content-Type-Options": "nosniff",
  });

  if (shouldUseLocalAccelRedirect()) {
    headers.set("X-Accel-Redirect", `/_private_media/${normalizedTargetId}/avatars/${avatarId}.webp`);
    return new Response(null, { headers });
  }

  try {
    const storage = getAssetStorage();
    const objectKey = userAvatarObjectKey(normalizedTargetId, avatarId);
    const meta = await storage.stat(objectKey);
    headers.set("Content-Length", String(meta.size));
    const stream = await storage.getWebStream(objectKey);
    return new Response(stream, { status: 200, headers });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const isNotFound =
      (error instanceof Error && "code" in error && error.code === "ENOENT")
      || (Boolean(error && typeof error === "object" && "name" in error && ["NotFound", "NoSuchKey", "NotFoundException"].includes(String(error.name))))
      || (Boolean(error && typeof error === "object" && "$metadata" in error && (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404));
    if (isNotFound) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
    throw error;
  }
}
