import { constants } from "node:fs";
import { open } from "node:fs/promises";
import sharp from "sharp";
import type { ActiveAiProvider } from "../model-registry";
import { ProviderApiError } from "./key-pool";

export async function readSafeFileBuffer(
  filePath: string,
  maxBytes: number,
  provider: ActiveAiProvider,
): Promise<Buffer> {
  const handle = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size <= 0 || info.size > maxBytes) {
      throw new ProviderApiError({
        provider,
        message: "Reference media exceeds allowed size limits.",
        status: 422,
        code: "REFERENCE_TOO_LARGE",
        category: "BAD_REQUEST",
        shouldFailover: false,
      });
    }
    const buf = Buffer.allocUnsafe(info.size);
    let offset = 0;
    while (offset < info.size) {
      const { bytesRead } = await handle.read(buf, offset, info.size - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== info.size) {
      throw new ProviderApiError({
        provider,
        message: "Reference media file ended unexpectedly while reading.",
        status: 422,
        code: "REFERENCE_UNREADABLE",
        category: "BAD_REQUEST",
        shouldFailover: false,
      });
    }
    return buf;
  } finally {
    await handle.close();
  }
}

/**
 * Downscales oversized reference images in-memory (<=1536px regular, <=2048px consolidated sheets)
 * to crisp WebP q88 before uploading/inlining to AI providers, reducing multimodal payload & vision
 * tokens while leaving original high-res assets untouched in private storage.
 */
export async function optimizeReferenceImageForProvider(
  buf: Buffer,
  mime: string,
  options?: { isSheet?: boolean; format?: "webp" | "jpeg" | "png" },
): Promise<{ buffer: Buffer; mime: string }> {
  const maxDim = options?.isSheet ? 2048 : 1536;
  const targetFormat = options?.format ?? "webp";
  try {
    const meta = await sharp(buf).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    const needsResize = width > maxDim || height > maxDim;
    const needsCompress = buf.length > 750_000 || (mime === "image/png" && targetFormat !== "png");
    if (!needsResize && !needsCompress && targetFormat === "webp") {
      return { buffer: buf, mime };
    }
    let pipeline = sharp(buf)
      .rotate()
      .resize(maxDim, maxDim, { fit: "inside", withoutEnlargement: true });
    let outMime = "image/webp";
    if (targetFormat === "jpeg") {
      pipeline = pipeline.jpeg({ quality: 88 });
      outMime = "image/jpeg";
    } else if (targetFormat === "png") {
      pipeline = pipeline.png({ compressionLevel: 8 });
      outMime = "image/png";
    } else {
      pipeline = pipeline.webp({ quality: 88 });
      outMime = "image/webp";
    }
    const optimized = await pipeline.toBuffer();
    if (optimized.length > 0 && (optimized.length < buf.length || targetFormat !== "webp")) {
      return { buffer: optimized, mime: outMime };
    }
    return { buffer: buf, mime };
  } catch {
    return { buffer: buf, mime };
  }
}
