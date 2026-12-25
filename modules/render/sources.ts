import { realpath } from "node:fs/promises";
import type { storedImages } from "@/db/schema";
import { assetFiles } from "@/modules/asset/storage";

export type SourceAsset = Pick<typeof storedImages.$inferSelect, "id" | "ownerUserId" | "universeId" | "assetType" | "mime" | "durationMs" | "readyAt" | "width" | "height">;

export async function mediaPath(asset: SourceAsset) {
  if (!asset.readyAt || !asset.mime || (asset.assetType !== "image" && asset.assetType !== "audio" && asset.assetType !== "video")) {
    throw new Error("Render source is not a ready media asset.");
  }
  const paths = await assetFiles(asset.ownerUserId, asset.universeId, asset.assetType, asset.id);
  if (await realpath(paths.original) !== paths.original) throw new Error("Render source path is invalid.");
  return paths.original;
}
