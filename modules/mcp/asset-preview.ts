import "server-only";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { storedImages, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { assetDetails } from "@/modules/asset/service";
import { materializeAsset } from "@/modules/asset/storage";
import { getUniverse } from "@/modules/universe/service";
import { mcpRichResult, type McpRichToolResult } from "./types";

const execFile = promisify(execFileCallback);

const MAX_PREVIEW_BYTES = 220_000;

export const assetPreviewInput = z.strictObject({
  universeId: z.uuid(),
  assetId: z.uuid(),
  maxDimension: z.number().int().min(128).max(1024).default(768),
  timestampMs: z.number().int().min(0).max(600_000).optional(),
});

export type AssetPreviewInput = z.output<typeof assetPreviewInput>;

export const normalizedMaskRegionSchema = z.strictObject({
  left: z.number().min(0).max(0.99),
  top: z.number().min(0).max(0.99),
  width: z.number().gt(0).max(1),
  height: z.number().gt(0).max(1),
});

export type NormalizedMaskRegion = z.output<typeof normalizedMaskRegionSchema>;

/**
 * Pure Sharp helper: renders normalized [0..1] rectangular regions into a binary
 * black(0)/white(255) single-channel PNG mask compatible with `queueAssetMaskInpaint`
 * and `compositeMaskInpaintZeroDrift` (white = paint/repair, black = preserve untouched).
 */
export async function buildMaskPngFromNormalizedRegions(
  sourceWidth: number,
  sourceHeight: number,
  regions: readonly NormalizedMaskRegion[],
): Promise<{ maskPng: Buffer; width: number; height: number; maskedPixels: number }> {
  if (regions.length === 0) {
    throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
  }
  const safeSrcW = Math.max(32, Math.round(sourceWidth));
  const safeSrcH = Math.max(32, Math.round(sourceHeight));
  const scale = Math.min(1, 1440 / Math.max(safeSrcW, safeSrcH));
  const width = Math.max(32, Math.round((safeSrcW * scale) / 2) * 2);
  const height = Math.max(32, Math.round((safeSrcH * scale) / 2) * 2);

  const raw = Buffer.alloc(width * height, 0);
  let maskedPixels = 0;

  for (const region of regions) {
    const x0 = Math.max(0, Math.min(width - 1, Math.floor(region.left * width)));
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(region.top * height)));
    const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil((region.left + region.width) * width)));
    const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil((region.top + region.height) * height)));
    for (let y = y0; y < y1; y += 1) {
      const rowStart = y * width;
      for (let x = x0; x < x1; x += 1) {
        if (raw[rowStart + x] === 0) {
          raw[rowStart + x] = 255;
          maskedPixels += 1;
        }
      }
    }
  }

  if (maskedPixels < 4) {
    throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
  }

  const maskPng = await sharp(raw, { raw: { width, height, channels: 1 } })
    .png({ compressionLevel: 6 })
    .toBuffer();

  return { maskPng, width, height, maskedPixels };
}

/**
 * Looks up an owned approved image asset's dimensions and renders normalized mask regions
 * into a base64 PNG mask ready for `queueAssetMaskInpaint`.
 */
export async function renderMaskBase64ForAssetRegions(
  ownerId: string,
  assetId: string,
  regions: readonly NormalizedMaskRegion[],
): Promise<string> {
  const db = getDatabase();
  const [source] = await db
    .select({
      id: storedImages.id,
      width: storedImages.width,
      height: storedImages.height,
    })
    .from(storedImages)
    .innerJoin(universes, eq(universes.id, storedImages.universeId))
    .where(
      and(
        eq(storedImages.id, assetId),
        eq(storedImages.ownerUserId, ownerId),
        eq(universes.ownerUserId, ownerId),
        eq(storedImages.assetType, "image"),
        isNotNull(storedImages.readyAt),
        isNotNull(storedImages.approvedAt),
        isNull(storedImages.archivedAt),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);
  if (!source) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }

  const built = await buildMaskPngFromNormalizedRegions(
    source.width ?? 1280,
    source.height ?? 720,
    regions,
  );
  return built.maskPng.toString("base64");
}

async function encodePreviewWebp(source: string | Buffer, maxDimension: number) {
  let encoded = await sharp(source, { limitInputPixels: 32_000_000 })
    .rotate()
    .resize(maxDimension, maxDimension, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 76 })
    .toBuffer({ resolveWithObject: true });

  if (encoded.data.length > MAX_PREVIEW_BYTES) {
    encoded = await sharp(source, { limitInputPixels: 32_000_000 })
      .rotate()
      .resize(Math.min(maxDimension, 640), Math.min(maxDimension, 640), {
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 58 })
      .toBuffer({ resolveWithObject: true });
  }

  return encoded;
}

async function extractVideoFramePng(videoPath: string, seekSeconds: number): Promise<Buffer> {
  const runExtract = async (withSeek: boolean) => {
    const args = [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-protocol_whitelist",
      "file,pipe",
      ...(withSeek && seekSeconds > 0 ? ["-ss", seekSeconds.toFixed(3)] : []),
      "-i",
      videoPath,
      "-frames:v",
      "1",
      "-f",
      "image2pipe",
      "-vcodec",
      "png",
      "pipe:1",
    ];
    const { stdout } = await execFile("ffmpeg", args, {
      encoding: "buffer",
      timeout: 15_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
  };

  try {
    const frame = await runExtract(seekSeconds > 0);
    if (frame.length > 0) return frame;
  } catch {
    // Fall back to frame 0 below
  }
  const fallback = await runExtract(false);
  if (fallback.length === 0) {
    throw new ApiError(422, "PREVIEW_UNAVAILABLE", "errors.unavailable");
  }
  return fallback;
}

/**
 * 0-credit Visual Asset Inspection for multimodal MCP clients:
 * Verifies universe/asset access, downscales owned image (or extracted video frame) safely via Sharp
 * to a compact WebP preview, and returns both metadata JSON (`text`) and an MCP native `image` block.
 */
export async function buildAssetPreviewForMcp(
  actorId: string,
  input: AssetPreviewInput,
): Promise<McpRichToolResult> {
  const [project, asset] = await Promise.all([
    getUniverse(actorId, input.universeId),
    assetDetails(actorId, input.universeId, input.assetId),
  ]);
  if (!asset || asset.archivedAt) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }

  const baseMeta = {
    assetId: asset.id,
    universeId: input.universeId,
    assetType: asset.assetType,
    title: asset.title || asset.originalName,
    mime: asset.mime,
    originalWidth: asset.width,
    originalHeight: asset.height,
    durationMs: asset.durationMs,
    approved: Boolean(asset.approvedAt),
    renderSource: asset.renderSource,
    creditsCharged: 0,
  };

  if (asset.assetType === "audio") {
    return mcpRichResult([
      {
        type: "text",
        text: JSON.stringify({
          ...baseMeta,
          previewAvailable: false,
          note: "Audio assets have no visual frames. Use metadata or quote_auto_caption to inspect spoken audio.",
        }),
      },
    ]);
  }

  if (asset.assetType === "image") {
    const mat = await materializeAsset(project.ownerUserId, input.universeId, "image", asset.id);
    try {
      const encoded = await encodePreviewWebp(mat.path, input.maxDimension);
      return mcpRichResult([
        {
          type: "text",
          text: JSON.stringify({
            ...baseMeta,
            previewAvailable: true,
            frameSource: "image_asset",
            previewMimeType: "image/webp",
            previewWidth: encoded.info.width,
            previewHeight: encoded.info.height,
            previewBytes: encoded.data.length,
          }),
        },
        {
          type: "image",
          data: encoded.data.toString("base64"),
          mimeType: "image/webp",
        },
      ]);
    } finally {
      await mat.cleanup();
    }
  }

  // Video asset: capture a frame via FFmpeg at requested timestampMs (or default 25% into clip),
  // falling back to an extracted child image if FFmpeg cannot decode the source container.
  const durationMs = asset.durationMs ?? 0;
  const clampedMs = input.timestampMs !== undefined
    ? (durationMs > 0 ? Math.min(input.timestampMs, Math.max(0, durationMs - 100)) : input.timestampMs)
    : (durationMs > 0 ? Math.min(1000, Math.floor(durationMs / 4)) : 0);

  const mat = await materializeAsset(project.ownerUserId, input.universeId, "video", asset.id);
  try {
    const pngFrame = await extractVideoFramePng(mat.path, clampedMs / 1000);
    const encoded = await encodePreviewWebp(pngFrame, input.maxDimension);
    return mcpRichResult([
      {
        type: "text",
        text: JSON.stringify({
          ...baseMeta,
          previewAvailable: true,
          frameSource: "ffmpeg_capture",
          capturedAtMs: clampedMs,
          previewMimeType: "image/webp",
          previewWidth: encoded.info.width,
          previewHeight: encoded.info.height,
          previewBytes: encoded.data.length,
        }),
      },
      {
        type: "image",
        data: encoded.data.toString("base64"),
        mimeType: "image/webp",
      },
    ]);
  } catch {
    // Fallback: use an existing extracted frame child asset (e.g. extracted tail frame) if present
    const [extracted] = await getDatabase()
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          eq(storedImages.parentAssetId, asset.id),
          eq(storedImages.universeId, input.universeId),
          eq(storedImages.ownerUserId, project.ownerUserId),
          eq(storedImages.assetType, "image"),
          eq(storedImages.renderSource, "extract"),
          isNotNull(storedImages.readyAt),
          isNull(storedImages.archivedAt),
        ),
      )
      .orderBy(desc(storedImages.createdAt))
      .limit(1);
    if (!extracted) {
      throw new ApiError(422, "PREVIEW_UNAVAILABLE", "errors.unavailable");
    }
    const childMat = await materializeAsset(project.ownerUserId, input.universeId, "image", extracted.id);
    try {
      const encoded = await encodePreviewWebp(childMat.path, input.maxDimension);
      return mcpRichResult([
        {
          type: "text",
          text: JSON.stringify({
            ...baseMeta,
            previewAvailable: true,
            frameSource: "extracted_tail_frame",
            extractedAssetId: extracted.id,
            previewMimeType: "image/webp",
            previewWidth: encoded.info.width,
            previewHeight: encoded.info.height,
            previewBytes: encoded.data.length,
          }),
        },
        {
          type: "image",
          data: encoded.data.toString("base64"),
          mimeType: "image/webp",
        },
      ]);
    } finally {
      await childMat.cleanup();
    }
  } finally {
    await mat.cleanup();
  }
}
