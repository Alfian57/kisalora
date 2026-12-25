export type AspectPreset = "16:9" | "4:3" | "1:1" | "21:9" | "free";
export type ExportFormat = "image/webp" | "image/jpeg" | "image/png";

export type ThumbnailTransform = {
  aspect: AspectPreset;
  freeRatio: number;
  zoom: number;
  panX: number;
  panY: number;
  rotate90: 0 | 90 | 180 | 270;
  straighten: number;
  flipH: boolean;
  flipV: boolean;
  brightness: number;
  contrast: number;
  saturation: number;
  outputWidth: number;
  outputHeight: number;
  lockAspect: boolean;
  format: ExportFormat;
  quality: number;
  showGrid: boolean;
};

export const MIN_OUTPUT_DIM = 128;
export const MAX_OUTPUT_DIM = 3840;
export const MAX_OUTPUT_PIXELS = 15_500_000;
export const MAX_UPLOAD_BYTES = 15_000_000;

export const ASPECT_PRESETS: readonly { id: AspectPreset; ratio: number | null }[] = [
  { id: "16:9", ratio: 16 / 9 },
  { id: "4:3", ratio: 4 / 3 },
  { id: "1:1", ratio: 1 },
  { id: "21:9", ratio: 21 / 9 },
  { id: "free", ratio: null },
];

export const DEFAULT_THUMBNAIL_TRANSFORM: ThumbnailTransform = {
  aspect: "16:9",
  freeRatio: 16 / 9,
  zoom: 1,
  panX: 0,
  panY: 0,
  rotate90: 0,
  straighten: 0,
  flipH: false,
  flipV: false,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  outputWidth: 1600,
  outputHeight: 900,
  lockAspect: true,
  format: "image/webp",
  quality: 0.9,
  showGrid: true,
};

export function getAspectRatio(aspect: AspectPreset, freeRatio: number): number {
  const safeFree = Number.isFinite(freeRatio) ? Math.min(4, Math.max(0.25, freeRatio)) : 16 / 9;
  switch (aspect) {
    case "16:9": return 16 / 9;
    case "4:3": return 4 / 3;
    case "1:1": return 1;
    case "21:9": return 21 / 9;
    case "free": return safeFree;
  }
}

export function clampOutputDimensions(
  width: number,
  height: number,
  maxPixels = MAX_OUTPUT_PIXELS,
): { width: number; height: number } {
  let w = Math.round(Number.isFinite(width) ? width : 1600);
  let h = Math.round(Number.isFinite(height) ? height : 900);
  w = Math.max(MIN_OUTPUT_DIM, Math.min(MAX_OUTPUT_DIM, w));
  h = Math.max(MIN_OUTPUT_DIM, Math.min(MAX_OUTPUT_DIM, h));

  if (w * h > maxPixels) {
    const scale = Math.sqrt(maxPixels / (w * h));
    w = Math.max(MIN_OUTPUT_DIM, Math.floor(w * scale));
    h = Math.max(MIN_OUTPUT_DIM, Math.floor(h * scale));
  }
  return { width: w, height: h };
}

export function dimensionsForAspect(aspect: AspectPreset, currentWidth: number, freeRatio: number): { width: number; height: number } {
  const ratio = getAspectRatio(aspect, freeRatio);
  const targetWidth = Math.max(MIN_OUTPUT_DIM, Math.min(MAX_OUTPUT_DIM, Math.round(currentWidth || 1600)));
  return clampOutputDimensions(targetWidth, Math.round(targetWidth / ratio));
}

export function computeCoverScale(
  imgWidth: number,
  imgHeight: number,
  frameWidth: number,
  frameHeight: number,
  totalDegrees: number,
): number {
  if (imgWidth <= 0 || imgHeight <= 0 || frameWidth <= 0 || frameHeight <= 0) return 1;
  const rad = (totalDegrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const requiredW = frameWidth * cos + frameHeight * sin;
  const requiredH = frameWidth * sin + frameHeight * cos;
  return Math.max(requiredW / imgWidth, requiredH / imgHeight);
}

export function formatExtension(format: ExportFormat): string {
  if (format === "image/jpeg") return "jpg";
  if (format === "image/png") return "png";
  return "webp";
}

export function renderThumbnailToCanvas(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  transform: ThumbnailTransform,
  targetWidth: number,
  targetHeight: number,
): void {
  const w = Math.max(1, Math.round(targetWidth));
  const h = Math.max(1, Math.round(targetHeight));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;
  if (imgW <= 0 || imgH <= 0) return;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  if (transform.format === "image/png") {
    ctx.clearRect(0, 0, w, h);
  } else {
    ctx.fillStyle = "#101214";
    ctx.fillRect(0, 0, w, h);
  }

  const totalDeg = transform.rotate90 + transform.straighten;
  const baseScale = computeCoverScale(imgW, imgH, w, h, totalDeg);
  const scale = baseScale * transform.zoom;

  ctx.filter = `brightness(${transform.brightness}%) contrast(${transform.contrast}%) saturate(${transform.saturation}%)`;
  ctx.translate(w / 2 + transform.panX * w, h / 2 + transform.panY * h);
  ctx.rotate((totalDeg * Math.PI) / 180);
  ctx.scale(transform.flipH ? -scale : scale, transform.flipV ? -scale : scale);
  ctx.drawImage(img, -imgW / 2, -imgH / 2, imgW, imgH);
  ctx.restore();
}

export async function exportThumbnailBlob(
  img: HTMLImageElement,
  transform: ThumbnailTransform,
): Promise<{ blob: Blob; width: number; height: number }> {
  const { width, height } = clampOutputDimensions(transform.outputWidth, transform.outputHeight);
  const canvas = document.createElement("canvas");
  renderThumbnailToCanvas(canvas, img, transform, width, height);

  const quality = transform.format === "image/png" ? undefined : transform.quality;
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, transform.format, quality);
  });
  if (!blob) throw new Error("THUMBNAIL_EXPORT_FAILED");
  return { blob, width, height };
}
