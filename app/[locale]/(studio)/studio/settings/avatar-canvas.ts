export type AvatarTransform = {
  zoom: number;
  panX: number;
  panY: number;
  rotateDeg: number;
  flipX: boolean;
  flipY: boolean;
  brightness: number;
  contrast: number;
};

export const DEFAULT_AVATAR_TRANSFORM: AvatarTransform = {
  zoom: 1,
  panX: 0,
  panY: 0,
  rotateDeg: 0,
  flipX: false,
  flipY: false,
  brightness: 100,
  contrast: 100,
};

export const AVATAR_EXPORT_SIZE = 512;

export function clampAvatarTransform(input: Partial<AvatarTransform>): AvatarTransform {
  const num = (value: number | undefined, fallback: number, min: number, max: number) =>
    typeof value === "number" && Number.isFinite(value)
      ? Math.max(min, Math.min(max, value))
      : fallback;
  return {
    zoom: Number(num(input.zoom, 1, 0.5, 3).toFixed(2)),
    panX: Number(num(input.panX, 0, -1.5, 1.5).toFixed(4)),
    panY: Number(num(input.panY, 0, -1.5, 1.5).toFixed(4)),
    rotateDeg: Math.round(num(input.rotateDeg, 0, -180, 180)),
    flipX: Boolean(input.flipX),
    flipY: Boolean(input.flipY),
    brightness: Math.round(num(input.brightness, 100, 50, 150)),
    contrast: Math.round(num(input.contrast, 100, 50, 150)),
  };
}

export function normalizeRotation(degrees: number): number {
  let d = ((degrees + 180) % 360 + 360) % 360 - 180;
  if (d === -180 && degrees > 0) d = 180;
  return Math.round(d);
}

export function computeAvatarCoverScale(
  sourceWidth: number,
  sourceHeight: number,
  targetSize: number,
): number {
  const safeW = Math.max(1, sourceWidth);
  const safeH = Math.max(1, sourceHeight);
  return Math.max(targetSize / safeW, targetSize / safeH);
}

export function renderAvatarToCanvas(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  transform: AvatarTransform,
  size: number,
  clipCircle: boolean,
) {
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.clearRect(0, 0, size, size);
  ctx.save();

  if (clipCircle) {
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
  }

  ctx.fillStyle = "#101a16";
  ctx.fillRect(0, 0, size, size);

  ctx.filter = `brightness(${transform.brightness}%) contrast(${transform.contrast}%)`;
  ctx.translate(size / 2 + transform.panX * size, size / 2 + transform.panY * size);
  ctx.rotate((transform.rotateDeg * Math.PI) / 180);
  ctx.scale(transform.flipX ? -1 : 1, transform.flipY ? -1 : 1);

  const cover = computeAvatarCoverScale(img.naturalWidth || img.width, img.naturalHeight || img.height, size);
  const drawW = (img.naturalWidth || img.width) * cover * transform.zoom;
  const drawH = (img.naturalHeight || img.height) * cover * transform.zoom;
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

export async function exportAvatarBlob(
  img: HTMLImageElement,
  transform: AvatarTransform,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  renderAvatarToCanvas(canvas, img, transform, AVATAR_EXPORT_SIZE, false);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Canvas export failed."));
      },
      "image/webp",
      0.9,
    );
  });
}
