import { createHash, randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import sharp from "sharp";
import type { Database } from "@/db/connect";
import { assetDependencies, storedImages, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import {
  commitStagedAsset,
  createScratchFilePath,
  deleteAssetObject,
  materializeAsset,
} from "@/modules/asset/storage";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import { enforceAccountCapacity, readEffectivePlan } from "@/modules/plans/entitlements";

export type CollageResultBuffer = {
  buffer: Buffer;
  width: number;
  height: number;
  bytes: number;
  sha256: string;
  mime: "image/webp";
};

/**
 * Composes 2-4 reference images into ONE crisp 16:9 (1536x864) matte gray #808080 collage
 * at 0 AI credits so complex multi-character + prop + location scenes fit inside tight API
 * reference-slot limits while keeping facial details large and legible.
 */
export async function composeReferenceCollageBuffer(
  sources: ReadonlyArray<Buffer>,
): Promise<CollageResultBuffer> {
  const inputs = sources.slice(0, 4);
  if (inputs.length < 2) {
    throw new Error("At least 2 source images are required to compose a reference collage.");
  }

  const width = 1536;
  const height = 864;
  const pad = 12;
  const bg = { r: 128, g: 128, b: 128, alpha: 1 };

  type Rect = { left: number; top: number; w: number; h: number };
  let rects: Rect[];
  if (inputs.length === 2) {
    const cellW = Math.floor((width - pad * 3) / 2);
    const cellH = height - pad * 2;
    rects = [
      { left: pad, top: pad, w: cellW, h: cellH },
      { left: pad * 2 + cellW, top: pad, w: cellW, h: cellH },
    ];
  } else if (inputs.length === 3) {
    // Hero character/face gets full left half for high facial pixel density; 2 right panels stack cleanly
    const leftW = Math.floor((width - pad * 3) * 0.52);
    const rightW = width - pad * 3 - leftW;
    const halfH = Math.floor((height - pad * 3) / 2);
    rects = [
      { left: pad, top: pad, w: leftW, h: height - pad * 2 },
      { left: pad * 2 + leftW, top: pad, w: rightW, h: halfH },
      { left: pad * 2 + leftW, top: pad * 2 + halfH, w: rightW, h: halfH },
    ];
  } else {
    const cellW = Math.floor((width - pad * 3) / 2);
    const cellH = Math.floor((height - pad * 3) / 2);
    rects = [
      { left: pad, top: pad, w: cellW, h: cellH },
      { left: pad * 2 + cellW, top: pad, w: cellW, h: cellH },
      { left: pad, top: pad * 2 + cellH, w: cellW, h: cellH },
      { left: pad * 2 + cellW, top: pad * 2 + cellH, w: cellW, h: cellH },
    ];
  }

  const overlays = await Promise.all(
    inputs.map(async (buf, idx) => {
      const r = rects[idx]!;
      const fitted = await sharp(buf, { limitInputPixels: 32_000_000 })
        .rotate()
        .resize(r.w, r.h, { fit: "contain", background: bg })
        .png()
        .toBuffer();
      return { input: fitted, left: r.left, top: r.top };
    }),
  );

  const buffer = await sharp({
    create: { width, height, channels: 4, background: bg },
  })
    .composite(overlays)
    .webp({ quality: 88 })
    .toBuffer();

  const sha256 = createHash("sha256").update(buffer).digest("hex");
  return {
    buffer,
    width,
    height,
    bytes: buffer.length,
    sha256,
    mime: "image/webp",
  };
}

export async function buildAndPersistReferenceCollage(
  db: Database,
  ownerId: string,
  universeId: string,
  input: {
    assetIds: string[];
    title?: string;
  },
) {
  const uniqueIds = [...new Set(input.assetIds)].slice(0, 4);
  if (uniqueIds.length < 2) {
    throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
  }

  const [project] = await db
    .select({ id: universes.id, projectLanguage: universes.projectLanguage })
    .from(universes)
    .where(
      and(
        eq(universes.id, universeId),
        eq(universes.ownerUserId, ownerId),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);
  if (!project) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const rows = await db
    .select({
      id: storedImages.id,
      title: storedImages.title,
      syntheticPolicyVersion: storedImages.syntheticPolicyVersion,
    })
    .from(storedImages)
    .where(
      and(
        inArray(storedImages.id, uniqueIds),
        eq(storedImages.universeId, universeId),
        eq(storedImages.ownerUserId, ownerId),
        eq(storedImages.assetType, "image"),
        isNotNull(storedImages.readyAt),
        isNotNull(storedImages.approvedAt),
        isNull(storedImages.archivedAt),
      ),
    );
  if (rows.length !== uniqueIds.length) {
    throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
  }

  const orderedIds = uniqueIds;
  const cleanups: Array<() => Promise<void>> = [];
  const buffers: Buffer[] = [];
  try {
    for (const id of orderedIds) {
      const mat = await materializeAsset(ownerId, universeId, "image", id);
      cleanups.push(mat.cleanup);
      buffers.push(await readFile(mat.path));
    }
  } finally {
    await Promise.allSettled(cleanups.map((fn) => fn()));
  }

  const collage = await composeReferenceCollageBuffer(buffers);
  const now = new Date();
  const folder = project.projectLanguage === "id" ? "Kolase Referensi" : "Reference Collages";
  const label = input.title?.trim() || `Smart Reference Collage (${orderedIds.length} refs)`;

  const syntheticVersions = new Set(rows.map((row) => row.syntheticPolicyVersion));
  const inheritedSyntheticPolicyVersion =
    syntheticVersions.size === 1 ? ([...syntheticVersions][0] ?? null) : null;

  let committedAssetId: string | null = null;
  try {
    return await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(382414034)`);
    const { limits } = await readEffectivePlan(tx, ownerId, now);
    const [{ usage }] = await tx
      .select({
        usage: sql<number>`coalesce(sum(${storedImages.bytes}), 0)`.mapWith(Number),
      })
      .from(storedImages)
      .innerJoin(universes, eq(universes.id, storedImages.universeId))
      .where(and(eq(storedImages.ownerUserId, ownerId), isNull(universes.deletedAt)));
    if (usage + collage.bytes > limits.storageBytes) {
      throw new ApiError(403, "STORAGE_QUOTA_EXCEEDED", "errors.storageQuota");
    }

    const [inserted] = await tx
      .insert(storedImages)
      .values({
        ownerUserId: ownerId,
        universeId,
        assetType: "image",
        renderSource: "extract",
        syntheticPolicyVersion: inheritedSyntheticPolicyVersion,
        originalName: `collage-${randomUUID()}.webp`,
        title: label.slice(0, 120),
        tags: ["smart-collage", "reference-pack"],
        folder,
        mime: collage.mime,
        bytes: collage.bytes,
        sha256: collage.sha256,
        width: collage.width,
        height: collage.height,
        readyAt: now,
        approvedAt: now,
      })
      .returning({ id: storedImages.id });

    const assetId = inserted!.id;
    await enforceAccountCapacity(tx, ownerId, limits);
    await tx
      .insert(assetDependencies)
      .values(
        orderedIds.map((sourceId) => ({
          universeId,
          sourceAssetId: sourceId,
          targetAssetId: assetId,
          relation: "reference_to_output" as const,
        })),
      )
      .onConflictDoNothing();

    const scratchPath = await createScratchFilePath(`collage-${assetId}.webp`);
    try {
      await writeFile(scratchPath, collage.buffer, { mode: 0o640 });
      committedAssetId = assetId;
      await commitStagedAsset(
        ownerId,
        universeId,
        "image",
        assetId,
        scratchPath,
        collage.bytes,
        collage.sha256,
        collage.mime,
      );
    } catch (error) {
      committedAssetId = null;
      await deleteAssetObject(ownerId, universeId, "image", assetId).catch(() => undefined);
      throw error;
    } finally {
      await rm(scratchPath, { force: true }).catch(() => undefined);
    }

    return {
      collageAssetId: assetId,
      width: collage.width,
      height: collage.height,
      bytes: collage.bytes,
      sourceAssetIds: orderedIds,
    };
  });
  } catch (error) {
    if (committedAssetId) {
      await deleteAssetObject(ownerId, universeId, "image", committedAssetId).catch(() => undefined);
    }
    throw error;
  }
}
