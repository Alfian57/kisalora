import { createHash } from "node:crypto";
import sharp from "sharp";

export type PixelRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type SquarePatchBox = {
  x: number;
  y: number;
  size: number;
  featherPx?: number;
};

export type ExtractedPatchResult = {
  buffer: Buffer;
  width: number;
  height: number;
  cropBox: { left: number; top: number; size: number };
  sourceWidth: number;
  sourceHeight: number;
  sha256: string;
};

export type ZeroDriftCompositeResult = {
  buffer: Buffer;
  width: number;
  height: number;
  mime: "image/png";
  bytes: number;
  sha256: string;
  alignedOffset: { dx: number; dy: number };
};

/**
 * Clamps a requested square patch box cleanly inside image bounds.
 */
export function clampSquareBox(
  box: SquarePatchBox,
  sourceWidth: number,
  sourceHeight: number,
): { left: number; top: number; size: number } {
  const maxSquare = Math.max(32, Math.min(sourceWidth, sourceHeight));
  const size = Math.max(32, Math.min(Math.round(box.size), maxSquare));
  const left = Math.max(0, Math.min(Math.round(box.x), sourceWidth - size));
  const top = Math.max(0, Math.min(Math.round(box.y), sourceHeight - size));
  return { left, top, size };
}

/**
 * Extracts a 1:1 square head/face patch from an image and upscales it with Lanczos3
 * to `targetSize x targetSize` (default 1024px) for high-precision Face-Detailer editing.
 */
export async function extractSquarePatchBuffer(
  source: string | Buffer,
  box: SquarePatchBox,
  targetSize = 1024,
): Promise<ExtractedPatchResult> {
  const meta = await sharp(source, { limitInputPixels: 32_000_000 }).metadata();
  const sourceWidth = meta.width ?? 0;
  const sourceHeight = meta.height ?? 0;
  if (sourceWidth < 32 || sourceHeight < 32) {
    throw new Error("Source image dimensions are too small for face patch extraction.");
  }
  const cropBox = clampSquareBox(box, sourceWidth, sourceHeight);
  const safeTarget = Math.max(128, Math.min(2048, Math.round(targetSize)));
  const buffer = await sharp(source, { limitInputPixels: 32_000_000 })
    .extract({ left: cropBox.left, top: cropBox.top, width: cropBox.size, height: cropBox.size })
    .resize(safeTarget, safeTarget, { kernel: sharp.kernel.lanczos3 })
    .png()
    .toBuffer();

  return {
    buffer,
    width: safeTarget,
    height: safeTarget,
    cropBox,
    sourceWidth,
    sourceHeight,
    sha256: createHash("sha256").update(buffer).digest("hex"),
  };
}

/**
 * Generates an 8-bit single-channel cosine-feathered elliptical alpha mask (`size x size`).
 * Exterior pixels (radius >= 1.0) are strictly 0 so unmasked pixels remain 100% untouched (zero drift).
 */
export function createCosineEllipticalFeatherMask(size: number, featherPx?: number): Buffer {
  const mask = Buffer.alloc(size * size);
  const radius = size / 2;
  const effectiveFeather = Math.max(4, Math.min(Math.floor(radius * 0.45), featherPx ?? Math.round(size * 0.14)));
  const innerRadius = Math.max(1, radius - effectiveFeather);

  for (let y = 0; y < size; y += 1) {
    const dy = y + 0.5 - radius;
    for (let x = 0; x < size; x += 1) {
      const dx = x + 0.5 - radius;
      const dist = Math.hypot(dx, dy);
      let alpha = 0;
      if (dist <= innerRadius) {
        alpha = 255;
      } else if (dist < radius) {
        const t = (dist - innerRadius) / (radius - innerRadius);
        alpha = Math.round(255 * 0.5 * (1 + Math.cos(Math.PI * t)));
      }
      mask[y * size + x] = alpha;
    }
  }
  return mask;
}

/**
 * Border-ring Mean Absolute Difference (MAD) alignment between original crop and edited patch.
 * Detects subtle AI spatial shifts (`dx, dy in [-maxShift..+maxShift]`) on the outer background ring
 * so the face patch snaps into exact pixel registration before compositing.
 */
export function findOptimalBorderRingOffset(
  origRgb: Buffer,
  editedRgb: Buffer,
  size: number,
  maxShift = 6,
): { dx: number; dy: number } {
  const safeShift = Math.max(0, Math.min(12, Math.floor(maxShift)));
  if (safeShift === 0 || size < 32) return { dx: 0, dy: 0 };

  const half = size / 2;
  const rInner = half * 0.72;
  const rOuter = half * 0.96;
  const step = size >= 256 ? 2 : 1;

  // Pre-collect sample coordinates on the border ring
  const sampleCoords: Array<{ x: number; y: number }> = [];
  for (let y = safeShift; y < size - safeShift; y += step) {
    const dy = y - half;
    for (let x = safeShift; x < size - safeShift; x += step) {
      const dx = x - half;
      const r = Math.hypot(dx, dy);
      if (r >= rInner && r <= rOuter) {
        sampleCoords.push({ x, y });
      }
    }
  }
  if (sampleCoords.length === 0) return { dx: 0, dy: 0 };

  let bestDx = 0;
  let bestDy = 0;
  let bestMad = Number.POSITIVE_INFINITY;

  for (let shiftY = -safeShift; shiftY <= safeShift; shiftY += 1) {
    for (let shiftX = -safeShift; shiftX <= safeShift; shiftX += 1) {
      let totalDiff = 0;
      for (const { x, y } of sampleCoords) {
        const oi = (y * size + x) * 3;
        const ei = ((y + shiftY) * size + (x + shiftX)) * 3;
        totalDiff +=
          Math.abs(origRgb[oi]! - editedRgb[ei]!)
          + Math.abs(origRgb[oi + 1]! - editedRgb[ei + 1]!)
          + Math.abs(origRgb[oi + 2]! - editedRgb[ei + 2]!);
      }
      const mad = totalDiff / (sampleCoords.length * 3);
      // Slight tie-breaker preference for (0,0) when MAD is virtually identical
      const bias = (Math.abs(shiftX) + Math.abs(shiftY)) * 0.02;
      if (mad + bias < bestMad) {
        bestMad = mad + bias;
        bestDx = shiftX;
        bestDy = shiftY;
      }
    }
  }

  return { dx: bestDx, dy: bestDy };
}

/**
 * Zero-Drift Face-Detailer Composite:
 * Resizes the AI-edited 1024px head patch back to the original crop dimensions using Lanczos3,
 * aligns via border-ring MAD, applies a cosine-feathered elliptical alpha mask, and composites
 * ONLY inside the patch box onto the untouched original image canvas.
 * Every pixel outside the feathered ellipse retains exact diff === 0 vs the original image!
 */
export async function compositeFacePatchZeroDrift(
  originalSource: string | Buffer,
  editedPatchSource: string | Buffer,
  box: SquarePatchBox,
  options?: { maxShift?: number },
): Promise<ZeroDriftCompositeResult> {
  const origMeta = await sharp(originalSource, { limitInputPixels: 32_000_000 }).metadata();
  const width = origMeta.width ?? 0;
  const height = origMeta.height ?? 0;
  if (width < 32 || height < 32) {
    throw new Error("Original image is too small for zero-drift face composite.");
  }

  const crop = clampSquareBox(box, width, height);
  const [origRaw, origPatchRgb, editedPatchRgb] = await Promise.all([
    sharp(originalSource, { limitInputPixels: 32_000_000 })
      .ensureAlpha()
      .raw()
      .toBuffer(),
    sharp(originalSource, { limitInputPixels: 32_000_000 })
      .extract({ left: crop.left, top: crop.top, width: crop.size, height: crop.size })
      .removeAlpha()
      .raw()
      .toBuffer(),
    sharp(editedPatchSource, { limitInputPixels: 32_000_000 })
      .resize(crop.size, crop.size, { kernel: sharp.kernel.lanczos3, fit: "fill" })
      .removeAlpha()
      .raw()
      .toBuffer(),
  ]);

  const alignedOffset = findOptimalBorderRingOffset(
    origPatchRgb,
    editedPatchRgb,
    crop.size,
    options?.maxShift ?? 6,
  );
  const mask = createCosineEllipticalFeatherMask(crop.size, box.featherPx);
  const out = Buffer.from(origRaw);

  for (let py = 0; py < crop.size; py += 1) {
    const sy = Math.max(0, Math.min(crop.size - 1, py + alignedOffset.dy));
    const destY = crop.top + py;
    for (let px = 0; px < crop.size; px += 1) {
      const alpha = mask[py * crop.size + px]!;
      if (alpha === 0) continue; // Guaranteed 0-diff outside feathered ellipse!
      const sx = Math.max(0, Math.min(crop.size - 1, px + alignedOffset.dx));
      const editIdx = (sy * crop.size + sx) * 3;
      const destIdx = (destY * width + (crop.left + px)) * 4;
      if (alpha === 255) {
        out[destIdx] = editedPatchRgb[editIdx]!;
        out[destIdx + 1] = editedPatchRgb[editIdx + 1]!;
        out[destIdx + 2] = editedPatchRgb[editIdx + 2]!;
      } else {
        const w = alpha / 255;
        const inv = 1 - w;
        out[destIdx] = Math.round(origRaw[destIdx]! * inv + editedPatchRgb[editIdx]! * w);
        out[destIdx + 1] = Math.round(origRaw[destIdx + 1]! * inv + editedPatchRgb[editIdx + 1]! * w);
        out[destIdx + 2] = Math.round(origRaw[destIdx + 2]! * inv + editedPatchRgb[editIdx + 2]! * w);
      }
    }
  }

  const buffer = await sharp(out, { raw: { width, height, channels: 4 } })
    .png({ compressionLevel: 6 })
    .toBuffer();

  return {
    buffer,
    width,
    height,
    mime: "image/png",
    bytes: buffer.length,
    sha256: createHash("sha256").update(buffer).digest("hex"),
    alignedOffset,
  };
}

/**
 * Zero-Drift Feathered Mask Composite for Localized Mask Inpainting:
 * Composites the AI-edited image strictly through the user's painted white mask (feathered smoothly),
 * guaranteeing every unmasked pixel retains exact 0-diff fidelity to the original source image!
 */
export async function compositeMaskInpaintZeroDrift(
  originalSource: string | Buffer,
  editedSource: string | Buffer,
  maskSource: string | Buffer,
  featherSigma = 4,
): Promise<ZeroDriftCompositeResult> {
  const origMeta = await sharp(originalSource, { limitInputPixels: 32_000_000 }).metadata();
  const width = origMeta.width ?? 0;
  const height = origMeta.height ?? 0;
  if (width < 16 || height < 16) {
    throw new Error("Original image dimensions are invalid for mask composite.");
  }

  // Mask painted in canvas is white strokes on transparent background; flatten on black to get clean luma matte
  const safeSigma = Math.max(0.5, Math.min(20, featherSigma));
  const [origRaw, editedRgb, maskGray] = await Promise.all([
    sharp(originalSource, { limitInputPixels: 32_000_000 }).ensureAlpha().raw().toBuffer(),
    sharp(editedSource, { limitInputPixels: 32_000_000 })
      .resize(width, height, { kernel: sharp.kernel.lanczos3, fit: "fill" })
      .removeAlpha()
      .raw()
      .toBuffer(),
    sharp(maskSource, { limitInputPixels: 32_000_000 })
      .flatten({ background: { r: 0, g: 0, b: 0 } })
      .resize(width, height, { kernel: sharp.kernel.lanczos3, fit: "fill" })
      .grayscale()
      .blur(safeSigma)
      .raw()
      .toBuffer(),
  ]);

  const out = Buffer.from(origRaw);
  const pixelCount = width * height;
  for (let i = 0; i < pixelCount; i += 1) {
    const rawAlpha = maskGray[i]!;
    if (rawAlpha < 8) continue; // Strictly untouched unmasked pixel (0 diff)
    const dIdx = i * 4;
    const eIdx = i * 3;
    if (rawAlpha >= 248) {
      out[dIdx] = editedRgb[eIdx]!;
      out[dIdx + 1] = editedRgb[eIdx + 1]!;
      out[dIdx + 2] = editedRgb[eIdx + 2]!;
    } else {
      const w = (rawAlpha - 8) / 240;
      const inv = 1 - w;
      out[dIdx] = Math.round(origRaw[dIdx]! * inv + editedRgb[eIdx]! * w);
      out[dIdx + 1] = Math.round(origRaw[dIdx + 1]! * inv + editedRgb[eIdx + 1]! * w);
      out[dIdx + 2] = Math.round(origRaw[dIdx + 2]! * inv + editedRgb[eIdx + 2]! * w);
    }
  }

  const buffer = await sharp(out, { raw: { width, height, channels: 4 } })
    .png({ compressionLevel: 6 })
    .toBuffer();

  return {
    buffer,
    width,
    height,
    mime: "image/png",
    bytes: buffer.length,
    sha256: createHash("sha256").update(buffer).digest("hex"),
    alignedOffset: { dx: 0, dy: 0 },
  };
}

/**
 * 0-Credit Sharp Lanczos3 Telephoto Punch-In Crop (supports custom rect or 16:9 snapped rect).
 */
export async function cropTelephotoBuffer(
  source: string | Buffer,
  rect: PixelRect,
  options?: { outputWidth?: number; outputHeight?: number; format?: "webp" | "png" },
): Promise<{
  buffer: Buffer;
  width: number;
  height: number;
  mime: "image/webp" | "image/png";
  bytes: number;
  sha256: string;
}> {
  const meta = await sharp(source, { limitInputPixels: 32_000_000 }).metadata();
  const srcW = meta.width ?? 0;
  const srcH = meta.height ?? 0;
  if (srcW < 32 || srcH < 32) {
    throw new Error("Source image too small to crop.");
  }
  const left = Math.max(0, Math.min(Math.round(rect.left), srcW - 16));
  const top = Math.max(0, Math.min(Math.round(rect.top), srcH - 16));
  const width = Math.max(16, Math.min(Math.round(rect.width), srcW - left));
  const height = Math.max(16, Math.min(Math.round(rect.height), srcH - top));

  let pipeline = sharp(source, { limitInputPixels: 32_000_000 }).extract({ left, top, width, height });
  const targetW = options?.outputWidth ? Math.min(3840, Math.max(64, Math.round(options.outputWidth))) : undefined;
  const targetH = options?.outputHeight ? Math.min(2160, Math.max(64, Math.round(options.outputHeight))) : undefined;
  if (targetW || targetH) {
    pipeline = pipeline.resize(targetW, targetH, { kernel: sharp.kernel.lanczos3, fit: "fill" });
  }

  const fmt = options?.format ?? "webp";
  const buffer = fmt === "png"
    ? await pipeline.png({ compressionLevel: 6 }).toBuffer()
    : await pipeline.webp({ quality: 92 }).toBuffer();
  const outMeta = await sharp(buffer).metadata();
  return {
    buffer,
    width: outMeta.width ?? targetW ?? width,
    height: outMeta.height ?? targetH ?? height,
    mime: fmt === "png" ? "image/png" : "image/webp",
    bytes: buffer.length,
    sha256: createHash("sha256").update(buffer).digest("hex"),
  };
}

/**
 * 0-Credit Above-Neckline Face-Only Extractor:
 * Automatically detects 16:9 3-Panel Headless Master Sheet (crops Panel 1 left-third above neckline)
 * or standard single portrait (crops upper-center face above collar), returning a clean 1024x1024 WebP.
 */
export async function extractAboveNeckFaceBuffer(
  source: string | Buffer,
  customRect?: PixelRect,
): Promise<{
  buffer: Buffer;
  width: number;
  height: number;
  mime: "image/webp";
  bytes: number;
  sha256: string;
}> {
  const meta = await sharp(source, { limitInputPixels: 32_000_000 }).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  if (w < 64 || h < 64) {
    throw new Error("Source image too small to extract face-only crop.");
  }

  let rect: PixelRect;
  if (customRect) {
    rect = customRect;
  } else if (w / h >= 1.45) {
    // 16:9 3-Panel Headless Master Sheet: Panel 1 (left third) holds the Hi-Res Face Close-Up
    const panelW = Math.floor(w / 3);
    const cropSize = Math.min(panelW, Math.floor(h * 0.62));
    rect = {
      left: Math.max(0, Math.floor((panelW - cropSize) / 2)),
      top: Math.max(0, Math.floor(h * 0.04)),
      width: cropSize,
      height: cropSize,
    };
  } else {
    // Standard portrait: upper-center square above neckline/collar
    const cropSize = Math.min(Math.floor(w * 0.72), Math.floor(h * 0.56));
    rect = {
      left: Math.max(0, Math.floor((w - cropSize) / 2)),
      top: Math.max(0, Math.floor(h * 0.05)),
      width: cropSize,
      height: cropSize,
    };
  }

  const out = await cropTelephotoBuffer(source, rect, { outputWidth: 1024, outputHeight: 1024, format: "webp" });
  return { ...out, mime: "image/webp" };
}
