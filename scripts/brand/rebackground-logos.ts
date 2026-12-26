import { resolve } from "node:path";
import sharp from "sharp";

const ROOT = process.cwd();
const EMBLEM_SRC = resolve(ROOT, "public/brand/kisalora-emblem-transparent.png");
const LOGO_APPROVED = resolve(ROOT, "public/brand/kisalora-logo-approved.png");
const WORDMARK_TRANSPARENT = resolve(ROOT, "public/brand/kisalora-wordmark-transparent.png");

const STUDIO_BG = { r: 16, g: 18, b: 20 } as const; // #101214

function buildDarkStudioBackdropSvg(size: number): Buffer {
  const cx = Math.round(size / 2);
  const cy = Math.round(size / 2);
  const r = Math.round(size * 0.44);
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <defs>
        <radialGradient id="g" cx="50%" cy="50%" r="48%">
          <stop offset="0%" stop-color="#192923" stop-opacity="0.72" />
          <stop offset="68%" stop-color="#121716" stop-opacity="0.45" />
          <stop offset="100%" stop-color="#101214" stop-opacity="0" />
        </radialGradient>
      </defs>
      <rect width="${size}" height="${size}" fill="#101214" />
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#g)" />
    </svg>`,
    "utf8",
  );
}

async function generateSquareIcon(outputPath: string, size: number, insetRatio: number): Promise<void> {
  const emblemSize = Math.round(size * insetRatio);
  const offset = Math.round((size - emblemSize) / 2);
  const backdrop = buildDarkStudioBackdropSvg(size);
  const emblem = await sharp(EMBLEM_SRC)
    .resize(emblemSize, emblemSize, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  await sharp(backdrop)
    .composite([{ input: emblem, left: offset, top: offset }])
    .png({ compressionLevel: 9 })
    .toFile(outputPath);
}

async function rebackgroundApprovedLogo(): Promise<void> {
  const { data, info } = await sharp(LOGO_APPROVED)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // Sample average corner background color (forest green matte)
  const corners = [
    0,
    (info.width - 1) * 4,
    (info.height - 1) * info.width * 4,
    ((info.height - 1) * info.width + (info.width - 1)) * 4,
  ];
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  for (const idx of corners) {
    bgR += data[idx] ?? 0;
    bgG += data[idx + 1] ?? 0;
    bgB += data[idx + 2] ?? 0;
  }
  bgR /= corners.length;
  bgG /= corners.length;
  bgB /= corners.length;

  const transparent = Buffer.alloc(data.length);
  const composited = Buffer.alloc(data.length);

  // Foreground colors are warm antique gold (~#D6B56E) and warm ivory (~#F1EDE0),
  // both far from dark forest green (~#0C2821) in RGB distance and red channel.
  const lowDist = 14;
  const highDist = 72;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;

    const dr = r - bgR;
    const dg = g - bgG;
    const db = b - bgB;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);

    let alpha: number;
    if (dist <= lowDist) {
      alpha = 0;
    } else if (dist >= highDist) {
      alpha = 1;
    } else {
      alpha = (dist - lowDist) / (highDist - lowDist);
      // Smoothstep curve for clean anti-aliased edges
      alpha = alpha * alpha * (3 - 2 * alpha);
    }

    // Color decontamination for partial-alpha edge pixels so no green fringe leaks
    let fr = r;
    let fg = g;
    let fb = b;
    if (alpha > 0.02 && alpha < 0.99) {
      fr = Math.min(255, Math.max(0, Math.round((r - (1 - alpha) * bgR) / alpha)));
      fg = Math.min(255, Math.max(0, Math.round((g - (1 - alpha) * bgG) / alpha)));
      fb = Math.min(255, Math.max(0, Math.round((b - (1 - alpha) * bgB) / alpha)));
    }

    transparent[i] = fr;
    transparent[i + 1] = fg;
    transparent[i + 2] = fb;
    transparent[i + 3] = Math.round(alpha * 255);

    composited[i] = Math.round(fr * alpha + STUDIO_BG.r * (1 - alpha));
    composited[i + 1] = Math.round(fg * alpha + STUDIO_BG.g * (1 - alpha));
    composited[i + 2] = Math.round(fb * alpha + STUDIO_BG.b * (1 - alpha));
    composited[i + 3] = 255;
  }

  await sharp(transparent, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png({ compressionLevel: 9 })
    .toFile(WORDMARK_TRANSPARENT);

  await sharp(composited, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png({ compressionLevel: 9 })
    .toFile(LOGO_APPROVED);
}

async function main(): Promise<void> {
  await generateSquareIcon(resolve(ROOT, "public/brand/kisalora-icon-512.png"), 512, 0.72);
  await generateSquareIcon(resolve(ROOT, "public/brand/kisalora-studio-icon.png"), 192, 0.72);
  await generateSquareIcon(resolve(ROOT, "app/apple-icon.png"), 180, 0.72);
  await rebackgroundApprovedLogo();
  console.log("Re-matted all Kisalora brand logos to Dark Studio (#101214).");
}

await main();
