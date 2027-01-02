import { execFile as execFileCallback } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, rm, stat } from "node:fs/promises";
import { promisify } from "node:util";
import sharp from "sharp";
import type { Transaction } from "@/db/connect";
import { assetDependencies, storedImages } from "@/db/schema";
import { enforceAccountCapacity, readEffectivePlan } from "@/modules/plans/entitlements";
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
    syntheticPolicyVersion?: string | null;
    now: Date;
  },
): Promise<string | null> {
  // Run inside a SAVEPOINT so any SQL error cannot abort the caller's outer transaction (25P02).
  let tailId: string | null = null;
  let committedAssetId: string | null = null;
  const tempPath = await createScratchFilePath(`tail-${input.videoAssetId}-${randomUUID()}.png`);
  try {
    await execFile(
      "ffmpeg",
      [
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-y",
        "-sseof",
        "-0.5",
        "-i",
        input.videoPath,
        "-vf",
        "reverse",
        "-frames:v",
        "1",
        tempPath,
      ],
      { timeout: 25_000, maxBuffer: 256_000 },
    );

    const [fileInfo, meta, rawBytes] = await Promise.all([
      stat(tempPath),
      sharp(tempPath).metadata(),
      readFile(tempPath),
    ]);
    if (!fileInfo.size || !meta.width || !meta.height) {
      throw new Error("Extracted tail frame is empty or unreadable.");
    }
    const sha256 = createHash("sha256").update(rawBytes).digest("hex");

    tailId = await tx.transaction(async (sp) => {
      const [inserted] = await sp
        .insert(storedImages)
        .values({
          ownerUserId: input.ownerUserId,
          universeId: input.universeId,
          assetType: "image",
          renderSource: "extract",
          originalName: `tail-frame-${input.videoAssetId}.png`,
          title: `${input.videoTitle.slice(0, 96)} (Last Frame)`,
          tags: ["tail-frame", "continuity-relay"],
          folder: input.folder.slice(0, 80),
          parentAssetId: input.videoAssetId,
          syntheticPolicyVersion: input.syntheticPolicyVersion ?? null,
          mime: "image/png",
          bytes: fileInfo.size,
          sha256,
          width: meta.width,
          height: meta.height,
          readyAt: input.now,
        })
        .returning({ id: storedImages.id });

      if (!inserted) return null;
      const { limits } = await readEffectivePlan(sp, input.ownerUserId, input.now);
      await enforceAccountCapacity(sp, input.ownerUserId, limits);

      committedAssetId = inserted.id;
      await commitStagedAsset(
        input.ownerUserId,
        input.universeId,
        "image",
        inserted.id,
        tempPath,
        fileInfo.size,
        sha256,
        "image/png",
      );

      await sp
        .insert(assetDependencies)
        .values({
          universeId: input.universeId,
          sourceAssetId: input.videoAssetId,
          targetAssetId: inserted.id,
          relation: "video_to_tail_frame",
        })
        .onConflictDoNothing();
      return inserted.id;
    });
    return tailId;
  } catch {
    const toClean = tailId ?? committedAssetId;
    if (toClean) {
      await deleteAssetObject(input.ownerUserId, input.universeId, "image", toClean).catch(() => undefined);
    }
    return null;
  } finally {
    await rm(tempPath, { force: true }).catch(() => undefined);
  }
}
