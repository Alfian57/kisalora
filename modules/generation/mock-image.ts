import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import sharp from "sharp";
import { imageSize } from "./contracts";

export async function renderMockImage(
  prompt: string,
  referencePath?: string,
  sheetLayout?: { cols: number; rows: number },
) {
  const seed = createHash("sha256").update(prompt).digest();
  if (sheetLayout && (sheetLayout.cols > 1 || sheetLayout.rows > 1)) {
    const cols = Math.max(1, Math.min(6, Math.floor(sheetLayout.cols)));
    const rows = Math.max(1, Math.min(6, Math.floor(sheetLayout.rows)));
    const width = 1280;
    const height = 720;
    const cellW = Math.floor(width / cols);
    const cellH = Math.floor(height / rows);
    const pixels = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
      const rIdx = Math.min(rows - 1, Math.floor(y / cellH));
      const localY = y - rIdx * cellH;
      for (let x = 0; x < width; x++) {
        const cIdx = Math.min(cols - 1, Math.floor(x / cellW));
        const localX = x - cIdx * cellW;
        const offset = (y * width + x) * 3;
        const isBorder = localX < 4 || localY < 4 || localX >= cellW - 4 || localY >= cellH - 4;
        if (isBorder) {
          pixels[offset] = 16;
          pixels[offset + 1] = 18;
          pixels[offset + 2] = 20;
          continue;
        }
        const cellId = rIdx * cols + cIdx;
        const accent = seed[cellId % seed.length];
        const grad = localX / Math.max(1, cellW);
        pixels[offset] = Math.min(255, Math.round(16 + ((cellId * 37 + accent) % 140) * (0.4 + 0.6 * grad)));
        pixels[offset + 1] = Math.min(255, Math.round(37 + ((cellId * 53 + seed[1]) % 130) * (0.5 + 0.5 * (1 - grad))));
        pixels[offset + 2] = Math.min(255, Math.round(31 + ((cellId * 29 + seed[2]) % 100)));
      }
    }
    return sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
  }
  const size = imageSize;
  if (referencePath) {
    const handle = await open(referencePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if ((await handle.stat()).size > 15_000_000) throw new Error("Reference image exceeds the byte limit.");
      return sharp(await handle.readFile(), { limitInputPixels: 16_000_000, failOn: "warning" })
        .rotate().resize(size, size, { fit: "contain", background: "#10251f" })
        .modulate({ brightness: 0.95 + seed[0] / 2550, saturation: 0.85 + seed[1] / 1275 })
        .png().toBuffer();
    } finally {
      await handle.close();
    }
  }

  const pixels = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = (y * size + x) * 3;
      const distance = Math.hypot(x - (250 + seed[0]), y - (220 + seed[1]));
      const light = Math.max(0, 1 - distance / (310 + seed[2]));
      const ridge = y > 490 + Math.sin(x / (44 + seed[3] / 4)) * 70 ? 0.45 : 1;
      pixels[offset] = Math.round((14 + 203 * light) * ridge);
      pixels[offset + 1] = Math.round((37 + 144 * light) * ridge);
      pixels[offset + 2] = Math.round((30 + 62 * light) * ridge);
    }
  }
  return sharp(pixels, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer();
}
