import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { readFile, rm, stat } from "node:fs/promises";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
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
import { createSeamlessLoopFile, type SeamlessLoopMode } from "./seamless-loop-core";

export type { SeamlessLoopMode } from "./seamless-loop-core";

/**
 * Generates a 0-credit Seamless Loop or Boomerang MP4 from any ready video asset and persists it
 * into the owner's private universe Media Library with storage quota + asset_dependencies provenance.
 */
export async function generateSeamlessLoopAsset(
  db: Database,
  ownerId: string,
  assetId: string,
  input: {
    mode: SeamlessLoopMode;
    crossfadeSeconds?: number;
    title?: string;
  },
) {
  const [source] = await db
    .select({
      id: storedImages.id,
      universeId: storedImages.universeId,
      title: storedImages.title,
      originalName: storedImages.originalName,
      folder: storedImages.folder,
      durationMs: storedImages.durationMs,
      syntheticPolicyVersion: storedImages.syntheticPolicyVersion,
    })
    .from(storedImages)
    .innerJoin(universes, eq(universes.id, storedImages.universeId))
    .where(
      and(
        eq(storedImages.id, assetId),
        eq(storedImages.ownerUserId, ownerId),
        eq(universes.ownerUserId, ownerId),
        eq(storedImages.assetType, "video"),
        isNotNull(storedImages.readyAt),
        isNull(storedImages.archivedAt),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);
  if (!source) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const maxMs = input.mode === "boomerang" ? 20_000 : 45_000;
  if (typeof source.durationMs === "number" && source.durationMs > maxMs) {
    throw new ApiError(422, "VIDEO_TOO_LONG", "errors.validation");
  }

  const mat = await materializeAsset(ownerId, source.universeId, "video", source.id);
  const outScratch = await createScratchFilePath(`loop-${source.id}-${randomUUID()}.mp4`);
  try {
    const probed = await createSeamlessLoopFile(
      mat.path,
      outScratch,
      input.mode,
      input.crossfadeSeconds ?? 0.6,
    );
    const [fileInfo, rawBytes] = await Promise.all([stat(outScratch), readFile(outScratch)]);
    const sha256 = createHash("sha256").update(rawBytes).digest("hex");
    const suffix = input.mode === "boomerang" ? "Boomerang Loop" : "Seamless Loop";
    const resolvedTitle = (input.title?.trim() || `${(source.title || source.originalName || "Clip").slice(0, 88)} (${suffix})`).slice(0, 120);
    const now = new Date();

    const newAssetId = await db.transaction(async (tx) => {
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
      if (usage + fileInfo.size > limits.storageBytes) {
        throw new ApiError(403, "STORAGE_QUOTA_EXCEEDED", "errors.storageQuota");
      }

      const [inserted] = await tx
        .insert(storedImages)
        .values({
          ownerUserId: ownerId,
          universeId: source.universeId,
          assetType: "video",
          renderSource: "extract",
          originalName: `loop-${input.mode}-${source.id.slice(0, 8)}.mp4`,
          title: resolvedTitle,
          tags: ["seamless-loop", input.mode, "zero-credit"],
          folder: (source.folder || "AI Studio").slice(0, 80),
          parentAssetId: source.id,
          syntheticPolicyVersion: source.syntheticPolicyVersion ?? null,
          mime: "video/mp4",
          bytes: fileInfo.size,
          sha256,
          width: probed.width,
          height: probed.height,
          durationMs: probed.durationMs,
          readyAt: now,
          approvedAt: now,
        })
        .returning({ id: storedImages.id });

      const id = inserted!.id;
      try {
        await commitStagedAsset(
          ownerId,
          source.universeId,
          "video",
          id,
          outScratch,
          fileInfo.size,
          sha256,
          "video/mp4",
        );
      } catch (error) {
        await deleteAssetObject(ownerId, source.universeId, "video", id).catch(() => undefined);
        throw error;
      }

      await tx
        .insert(assetDependencies)
        .values({
          universeId: source.universeId,
          sourceAssetId: source.id,
          targetAssetId: id,
          relation: "reference_to_output",
        })
        .onConflictDoNothing();

      await enforceAccountCapacity(tx, ownerId, limits);
      return id;
    });

    return {
      assetId: newAssetId,
      mode: input.mode,
      width: probed.width,
      height: probed.height,
      durationMs: probed.durationMs,
      bytes: fileInfo.size,
      creditsUsed: 0,
    };
  } finally {
    await rm(outScratch, { force: true }).catch(() => undefined);
    await mat.cleanup();
  }
}
