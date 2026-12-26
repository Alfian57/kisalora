import { execFile as execFileCallback } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, rm, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import type { Transaction } from "@/db/connect";
import { assetDependencies, shots, storedImages } from "@/db/schema";
import { commitStagedAsset, createScratchFilePath, deleteAssetObject } from "@/modules/asset/storage";

const execFile = promisify(execFileCallback);

/**
 * Extracts the final visual frame of a completed video file using FFmpeg (-sseof -0.15)
 * and persists it as an approved private PNG asset for zero-credit Last-Frame Relay continuity.
 */
export async function extractAndPersistVideoTailFrame(
  tx: Transaction,
  input: {
    ownerUserId: string;
    universeId: string;
    videoAssetId: string;
    videoPath: string;
    videoTitle: string;
    folder: string;
    shotId?: string | null;
    now: Date;
  },
): Promise<string | null> {
  const [inserted] = await tx
    .insert(storedImages)
    .values({
      ownerUserId: input.ownerUserId,
      universeId: input.universeId,
      assetType: "image",
      renderSource: "extract",
      title: `${input.videoTitle.slice(0, 96)} (Last Frame)`,
      tags: ["tail-frame", "continuity-relay"],
      folder: input.folder.slice(0, 80),
      parentAssetId: input.videoAssetId,
      bytes: 1,
    })
    .returning({ id: storedImages.id });

  if (!inserted) return null;
  const tailId = inserted.id;
  const tempPath = await createScratchFilePath(`tail-${tailId}-${randomUUID()}.png`);

  try {
    try {
      await execFile(
        "ffmpeg",
        [
          "-nostdin",
          "-hide_banner",
          "-loglevel",
          "error",
          "-y",
          "-sseof",
          "-0.15",
          "-i",
          input.videoPath,
          "-frames:v",
          "1",
          tempPath,
        ],
        { timeout: 25_000, maxBuffer: 256_000 },
      );
    } catch {
      // Fallback for ultra-short clips where -sseof -0.15 seeks before start
      await execFile(
        "ffmpeg",
        [
          "-nostdin",
          "-hide_banner",
          "-loglevel",
          "error",
          "-y",
          "-i",
          input.videoPath,
          "-frames:v",
          "1",
          tempPath,
        ],
        { timeout: 25_000, maxBuffer: 256_000 },
      );
    }

    const [fileInfo, meta, rawBytes] = await Promise.all([
      stat(tempPath),
      sharp(tempPath).metadata(),
      readFile(tempPath),
    ]);
    if (!fileInfo.size || !meta.width || !meta.height) {
      throw new Error("Extracted tail frame is empty or unreadable.");
    }
    const sha256 = createHash("sha256").update(rawBytes).digest("hex");
    await commitStagedAsset(
      input.ownerUserId,
      input.universeId,
      "image",
      tailId,
      tempPath,
      fileInfo.size,
      sha256,
      "image/png",
    );

    await tx
      .update(storedImages)
      .set({
        originalName: `tail-frame-${input.videoAssetId}.png`,
        mime: "image/png",
        bytes: fileInfo.size,
        sha256,
        width: meta.width,
        height: meta.height,
        readyAt: input.now,
        approvedAt: input.now,
      })
      .where(eq(storedImages.id, tailId));

    if (input.shotId) {
      await tx
        .update(shots)
        .set({ tailFrameAssetId: tailId })
        .where(eq(shots.id, input.shotId));
    }
    await tx
      .insert(assetDependencies)
      .values({
        universeId: input.universeId,
        sourceAssetId: input.videoAssetId,
        targetAssetId: tailId,
        relation: "video_to_tail_frame",
      })
      .onConflictDoNothing();
    return tailId;
  } catch {
    await deleteAssetObject(input.ownerUserId, input.universeId, "image", tailId).catch(() => undefined);
    await tx.delete(storedImages).where(eq(storedImages.id, tailId));
    return null;
  } finally {
    await rm(tempPath, { force: true }).catch(() => undefined);
  }
}
