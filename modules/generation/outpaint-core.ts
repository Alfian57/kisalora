import { createHash } from "node:crypto";
import sharp from "sharp";

export type OutpaintTargetAspect = "9:16" | "16:9" | "1:1" | "4:5";

export type PreparedOutpaintResult = {
  paddedImagePng: Buffer;
  maskPng: Buffer;
  width: number;
  height: number;
  padTop: number;
  padBottom: number;
  padLeft: number;
  padRight: number;
  paddedSha256: string;
  maskSha256: string;
};

function parseAspect(aspect: OutpaintTargetAspect): number {
  const [w, h] = aspect.split(":").map(Number);
  return w! / h!;
}

/**
 * Pure Sharp Canvas Pad + Zero-Drift Outpaint Mask Generator (0 credits):
 * Expands any image to target aspect ratio (`9:16`, `16:9`, `1:1`, `4:5`) keeping the entire
 * original composition intact in the center, pads new margins with mirrored edge color cues,
 * and builds an exact black(0)/white(255) mask so AI Mask Inpaint ONLY paints the new margins
 * while preserving the original pixels at exact diff === 0 via `compositeMaskInpaintZeroDrift`.
 */
export async function prepareOutpaintCanvasAndMask(
  source: string | Buffer,
  targetAspect: OutpaintTargetAspect,
  options?: { maxLongEdge?: number; seamOverlapPx?: number },
): Promise<PreparedOutpaintResult> {
  const meta = await sharp(source, { limitInputPixels: 32_000_000 }).metadata();
  const srcW = meta.width ?? 0;
  const srcH = meta.height ?? 0;
  if (srcW < 32 || srcH < 32) {
    throw new Error("Source image dimensions are too small for outpainting.");
  }

  const targetRatio = parseAspect(targetAspect);
  const srcRatio = srcW / srcH;

  let canvasW = srcW;
  let canvasH = srcH;
  if (srcRatio > targetRatio) {
    // Source is wider than target (e.g. 16:9 -> 9:16): extend top & bottom vertically
    canvasW = srcW;
    canvasH = Math.round(srcW / targetRatio);
  } else {
    // Source is taller than target (e.g. 9:16 -> 16:9): extend left & right horizontally
    canvasH = srcH;
    canvasW = Math.round(srcH * targetRatio);
  }

  // Cap long edge cleanly for AI inpainting budget while keeping even dimensions
  const maxLong = Math.max(256, Math.min(2048, options?.maxLongEdge ?? 1440));
  const scale = Math.min(1, maxLong / Math.max(canvasW, canvasH));
  const scaledSrcW = Math.max(32, Math.round((srcW * scale) / 2) * 2);
  const scaledSrcH = Math.max(32, Math.round((srcH * scale) / 2) * 2);
  const outW = Math.max(scaledSrcW, Math.round((canvasW * scale) / 2) * 2);
  const outH = Math.max(scaledSrcH, Math.round((canvasH * scale) / 2) * 2);

  const padLeft = Math.floor((outW - scaledSrcW) / 2);
  const padRight = outW - scaledSrcW - padLeft;
  const padTop = Math.floor((outH - scaledSrcH) / 2);
  const padBottom = outH - scaledSrcH - padTop;

  const resizedSrc = await sharp(source, { limitInputPixels: 32_000_000 })
    .resize(scaledSrcW, scaledSrcH, { kernel: sharp.kernel.lanczos3, fit: "fill" })
    .png()
    .toBuffer();

  // Mirror-extend the canvas so the inpaint model inherits edge palette & lighting cues seamlessly
  const paddedImagePng = await sharp(resizedSrc)
    .extend({
      top: padTop,
      bottom: padBottom,
      left: padLeft,
      right: padRight,
      extendWith: "mirror",
    })
    .png({ compressionLevel: 6 })
    .toBuffer();

  // Build single-channel mask: white (255) on extended margins, black (0) strictly across original frame
  const seam = Math.max(0, Math.min(12, options?.seamOverlapPx ?? 4));
  const maskRaw = Buffer.alloc(outW * outH, 255);
  const innerLeft = Math.min(outW, padLeft + (padLeft > 0 ? seam : 0));
  const innerRight = Math.max(innerLeft, outW - padRight - (padRight > 0 ? seam : 0));
  const innerTop = Math.min(outH, padTop + (padTop > 0 ? seam : 0));
  const innerBottom = Math.max(innerTop, outH - padBottom - (padBottom > 0 ? seam : 0));

  for (let y = innerTop; y < innerBottom; y += 1) {
    const rowStart = y * outW;
    for (let x = innerLeft; x < innerRight; x += 1) {
      maskRaw[rowStart + x] = 0;
    }
  }

  const maskPng = await sharp(maskRaw, { raw: { width: outW, height: outH, channels: 1 } })
    .png({ compressionLevel: 6 })
    .toBuffer();

  return {
    paddedImagePng,
    maskPng,
    width: outW,
    height: outH,
    padTop,
    padBottom,
    padLeft,
    padRight,
    paddedSha256: createHash("sha256").update(paddedImagePng).digest("hex"),
    maskSha256: createHash("sha256").update(maskPng).digest("hex"),
  };
}
