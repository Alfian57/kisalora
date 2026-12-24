import busboy from "busboy";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import type { Database } from "@/db/connect";
import { creatorProfiles, universeMembers, universes, user } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getStorageRoot } from "@/lib/config";

const MAX_AVATAR_UPLOAD_BYTES = 5_000_000;
const AVATAR_SIZE = 512;
const AVATAR_PREFIX = "avatar:";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseAvatarId(image: string | null | undefined): string | null {
  if (!image || !image.startsWith(AVATAR_PREFIX)) return null;
  const id = image.slice(AVATAR_PREFIX.length);
  return uuidPattern.test(id) ? id : null;
}

export function userAvatarUrl(userId: string, image: string | null | undefined): string | null {
  const avatarId = parseAvatarId(image);
  if (!avatarId) return null;
  return `/api/v1/users/${encodeURIComponent(userId)}/avatar?v=${encodeURIComponent(avatarId)}`;
}

async function ensureAvatarDir(userId: string, create: boolean): Promise<string> {
  if (!uuidPattern.test(userId)) throw new Error("Invalid user id.");
  const root = await realpath(getStorageRoot());
  let current = root;
  for (const segment of ["users", userId, "avatars"]) {
    current = join(/*turbopackIgnore: true*/ current, segment);
    if (create) {
      await mkdir(current, { mode: 0o750 }).catch((error: unknown) => {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      });
    }
    if (await realpath(/*turbopackIgnore: true*/ current) !== current) {
      throw new Error("Unexpected avatar storage directory.");
    }
  }
  return current;
}

async function readMultipartImage(request: Request): Promise<Buffer> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "errors.validation");
  }
  if (!request.body) {
    throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  }

  return new Promise<Buffer>((resolve, reject) => {
    const parser = busboy({
      headers: { "content-type": contentType },
      limits: { files: 1, fileSize: MAX_AVATAR_UPLOAD_BYTES, fields: 4 },
    });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let fileSeen = false;
    let failed = false;

    const fail = (error: ApiError) => {
      if (failed) return;
      failed = true;
      reject(error);
    };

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
      resolve(Buffer.concat(chunks));
    });

    Readable.fromWeb(request.body as unknown as Parameters<typeof Readable.fromWeb>[0]).pipe(parser);
  });
}

export async function uploadUserAvatar(db: Database, userId: string, request: Request) {
  const raw = await readMultipartImage(request);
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
  const dir = await ensureAvatarDir(userId, true);
  const filePath = join(dir, `${avatarId}.webp`);
  await writeFile(filePath, output, { flag: "wx", mode: 0o640 });

  const [previous] = await db.select({ image: user.image }).from(user).where(eq(user.id, userId)).limit(1);
  await db
    .update(user)
    .set({ image: `${AVATAR_PREFIX}${avatarId}`, updatedAt: new Date() })
    .where(eq(user.id, userId));

  const oldId = parseAvatarId(previous?.image);
  if (oldId && oldId !== avatarId) {
    await rm(join(dir, `${oldId}.webp`), { force: true }).catch(() => undefined);
  }

  return {
    avatarId,
    avatarUrl: `/api/v1/users/${encodeURIComponent(userId)}/avatar?v=${encodeURIComponent(avatarId)}`,
    bytes: output.length,
  };
}

export async function deleteUserAvatar(db: Database, userId: string) {
  const [previous] = await db.select({ image: user.image }).from(user).where(eq(user.id, userId)).limit(1);
  await db.update(user).set({ image: null, updatedAt: new Date() }).where(eq(user.id, userId));
  const oldId = parseAvatarId(previous?.image);
  if (oldId) {
    try {
      const dir = await ensureAvatarDir(userId, false);
      await rm(join(dir, `${oldId}.webp`), { force: true });
    } catch {
      // Directory may not exist yet
    }
  }
  return { deleted: true, avatarUrl: null };
}

export async function canReadUserAvatar(
  db: Database,
  viewer: { id: string; role: "user" | "admin" } | null,
  targetUserId: string,
): Promise<boolean> {
  if (!uuidPattern.test(targetUserId)) return false;
  if (viewer && (viewer.id === targetUserId || viewer.role === "admin")) return true;

  const [publicProfile] = await db
    .select({ id: creatorProfiles.id })
    .from(creatorProfiles)
    .where(and(eq(creatorProfiles.ownerUserId, targetUserId), eq(creatorProfiles.isPublic, true)))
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
        eq(universeMembers.userId, targetUserId),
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
        eq(universes.ownerUserId, targetUserId),
        eq(universeMembers.userId, viewer.id),
      ),
    )
    .limit(1);
  return Boolean(sharedAsMember);
}

export async function serveUserAvatar(
  db: Database,
  viewer: { id: string; role: "user" | "admin" } | null,
  targetUserId: string,
): Promise<Response> {
  if (!(await canReadUserAvatar(db, viewer, targetUserId))) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }
  const [target] = await db
    .select({ image: user.image })
    .from(user)
    .where(eq(user.id, targetUserId))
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

  if (process.env.NODE_ENV === "production") {
    headers.set("X-Accel-Redirect", `/_private_media/${targetUserId}/avatars/${avatarId}.webp`);
    return new Response(null, { headers });
  }

  const dir = await ensureAvatarDir(targetUserId, false);
  const filePath = join(dir, `${avatarId}.webp`);
  if (await realpath(filePath) !== filePath) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }
  const handle = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const bytes = await handle.readFile();
    headers.set("Content-Length", String(bytes.length));
    return new Response(new Uint8Array(bytes), { status: 200, headers });
  } finally {
    await handle.close();
  }
}
