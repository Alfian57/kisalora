import type { storedImages } from "@/db/schema";
import { materializeAsset } from "@/modules/asset/storage";

export type SourceAsset = Pick<
  typeof storedImages.$inferSelect,
  "id" | "ownerUserId" | "universeId" | "assetType" | "mime" | "durationMs" | "readyAt" | "width" | "height"
>;

/**
 * Resolves a local file path for FFmpeg/FFprobe processing.
 * In `local` mode returns the verified local storage path directly (zero copy).
 * In `s3` mode downloads transiently into `workDir` (caller cleans up `workDir` in `finally`).
 */
export async function mediaPath(asset: SourceAsset, workDir?: string): Promise<string> {
  if (!asset.readyAt || !asset.mime || (asset.assetType !== "image" && asset.assetType !== "audio" && asset.assetType !== "video")) {
    throw new Error("Render source is not a ready media asset.");
  }
  try {
    const materialized = await materializeAsset(asset.ownerUserId, asset.universeId, asset.assetType, asset.id, workDir);
    return materialized.path;
  } catch {
    throw new Error("Render source path is invalid.");
  }
}
