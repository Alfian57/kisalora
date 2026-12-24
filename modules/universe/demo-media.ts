import { createHash } from "node:crypto";
import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import type { Transaction } from "@/db/connect";
import { storedImages } from "@/db/schema";
import { reserveImageBytes } from "@/modules/asset/capacity";
import { assetFiles } from "@/modules/asset/storage";
import type { PlanLimits } from "@/modules/plans/catalog";

type MediaFileSpec = {
  key: string;
  preferred?: string;
  fallback?: string;
  title: readonly [en: string, id: string];
  folder: readonly [en: string, id: string];
  kind: "image" | "video" | "audio";
  mime?: string;
  width?: number;
  height?: number;
  durationMs?: number;
};

const imageSpecs: readonly MediaFileSpec[] = [
  {
    key: "charElara",
    preferred: "demo/verdant/char-elara.webp",
    fallback: "marketing/landing/elara-study.webp",
    title: ["Elara Vance · character study", "Elara Vance · lembar karakter"],
    folder: ["References", "Referensi"],
    kind: "image",
  },
  {
    key: "charBram",
    preferred: "demo/verdant/char-bram.webp",
    fallback: "marketing/landing/v01.webp",
    title: ["Bram Thornwood · observatory keeper", "Bram Thornwood · penjaga observatorium"],
    folder: ["References", "Referensi"],
    kind: "image",
  },
  {
    key: "charKaelen",
    preferred: "demo/verdant/char-kaelen.webp",
    fallback: "marketing/elara-observatory-poster.webp",
    title: ["Kaelen Voss · relic hunter", "Kaelen Voss · pemburu relik"],
    folder: ["References", "Referensi"],
    kind: "image",
  },
  {
    key: "locObservatory",
    preferred: "demo/verdant/loc-observatory.webp",
    fallback: "marketing/landing/v01.webp",
    title: ["Mistwood Observatory · study", "Menara Observatorium Kabut · ruang baca"],
    folder: ["Locations", "Lokasi"],
    kind: "image",
  },
  {
    key: "locArchive",
    preferred: "demo/verdant/loc-archive.webp",
    fallback: "marketing/landing/shot-s01.webp",
    title: ["The Verdant Archive · root doorway", "Perpustakaan Hutan · gerbang akar"],
    folder: ["Locations", "Lokasi"],
    kind: "image",
  },
  {
    key: "shot01",
    preferred: "demo/verdant/shot-01-crossing.webp",
    fallback: "marketing/landing/v03.webp",
    title: ["Shot 01 · Dusk over Amberstone Crossing", "Shot 01 · Senja di Jembatan Batu Ambar"],
    folder: ["Storyboard", "Storyboard"],
    kind: "image",
  },
  {
    key: "shot02",
    preferred: "demo/verdant/shot-02-observatory-exterior.webp",
    fallback: "marketing/elara-observatory-poster.webp",
    title: ["Shot 02 · Arrival at Mistwood Observatory", "Shot 02 · Tiba di Menara Observatorium"],
    folder: ["Storyboard", "Storyboard"],
    kind: "image",
  },
  {
    key: "shot03",
    preferred: "demo/verdant/shot-03-brams-warning.webp",
    fallback: "marketing/landing/v01.webp",
    title: ["Shot 03 · Bram's warning", "Shot 03 · Peringatan Bram"],
    folder: ["Storyboard", "Storyboard"],
    kind: "image",
  },
  {
    key: "shot04",
    preferred: "demo/verdant/shot-04-elara-resolve.webp",
    fallback: "marketing/landing/elara-study.webp",
    title: ["Shot 04 · Elara's resolve", "Shot 04 · Tekad Elara"],
    folder: ["Storyboard", "Storyboard"],
    kind: "image",
  },
  {
    key: "shot05",
    preferred: "demo/verdant/shot-05-kaelen-mist.webp",
    fallback: "marketing/landing/v02.webp",
    title: ["Shot 05 · Shadow in the mist", "Shot 05 · Bayangan di balik kabut"],
    folder: ["Storyboard", "Storyboard"],
    kind: "image",
  },
  {
    key: "shot06",
    preferred: "demo/verdant/shot-06-forest-trail.webp",
    fallback: "marketing/landing/v02.webp",
    title: ["Shot 06 · Through the Mistwood stream", "Shot 06 · Menyusuri aliran hutan kabut"],
    folder: ["Storyboard", "Storyboard"],
    kind: "image",
  },
  {
    key: "shot07",
    preferred: "demo/verdant/shot-07-root-sanctuary.webp",
    fallback: "marketing/landing/shot-s02.webp",
    title: ["Shot 07 · The Root Sanctuary", "Shot 07 · Gerbang Akar Purba"],
    folder: ["Storyboard", "Storyboard"],
    kind: "image",
  },
  {
    key: "shot08",
    preferred: "demo/verdant/shot-08-amber-key.webp",
    fallback: "marketing/landing/shot-s03.webp",
    title: ["Shot 08 · Resonance of the Amber Key", "Shot 08 · Resonansi Kunci Ambar"],
    folder: ["Storyboard", "Storyboard"],
    kind: "image",
  },
];

const referenceSlotKeys = ["front", "back", "sideLeft", "bodyDetail", "outfitDetail"] as const;
const referenceSlotFile: Record<(typeof referenceSlotKeys)[number], string> = {
  front: "front",
  back: "back",
  sideLeft: "side-left",
  bodyDetail: "body-detail",
  outfitDetail: "outfit-detail",
};
const referenceSlotLabels: Record<(typeof referenceSlotKeys)[number], readonly [en: string, id: string]> = {
  front: ["Front view", "Tampak depan"],
  back: ["Back view", "Tampak belakang"],
  sideLeft: ["Left side profile", "Tampak samping kiri"],
  bodyDetail: ["Body & face detail", "Detail tubuh & wajah"],
  outfitDetail: ["Outfit & prop detail", "Detail kostum & properti"],
};
const charRefNames = [
  ["elara", "Elara Vance"],
  ["bram", "Bram Thornwood"],
  ["kaelen", "Kaelen Voss"],
] as const;

const characterRefSpecs: readonly MediaFileSpec[] = charRefNames.flatMap(([charKey, displayName]) =>
  referenceSlotKeys.map((slot) => ({
    key: `ref_${charKey}_${slot}`,
    preferred: `demo/verdant/references/${charKey}-${referenceSlotFile[slot]}.webp`,
    title: [
      `${displayName} · ${referenceSlotLabels[slot][0]}`,
      `${displayName} · ${referenceSlotLabels[slot][1]}`,
    ] as const,
    folder: ["Character References", "Referensi Karakter"] as const,
    kind: "image" as const,
  })),
);

// All 8 generated 10s H.264 1280x720 MP4 clips for The Verdant Archive
const videoSpecs: readonly MediaFileSpec[] = [
  {
    key: "video01",
    preferred: "demo/verdant/videos/shot-01.mp4",
    title: ["Shot 01 · Amberstone Crossing (MP4)", "Shot 01 · Jembatan Batu Ambar (MP4)"],
    folder: ["Clips", "Klip Video"],
    kind: "video",
    mime: "video/mp4",
    width: 1280,
    height: 720,
    durationMs: 10_000,
  },
  {
    key: "video02",
    preferred: "demo/verdant/videos/shot-02.mp4",
    title: ["Shot 02 · Observatory Ridge (MP4)", "Shot 02 · Bukit Observatorium (MP4)"],
    folder: ["Clips", "Klip Video"],
    kind: "video",
    mime: "video/mp4",
    width: 1280,
    height: 720,
    durationMs: 10_000,
  },
  {
    key: "video03",
    preferred: "demo/verdant/videos/shot-03.mp4",
    title: ["Shot 03 · Bram's Warning (MP4)", "Shot 03 · Peringatan Bram (MP4)"],
    folder: ["Clips", "Klip Video"],
    kind: "video",
    mime: "video/mp4",
    width: 1280,
    height: 720,
    durationMs: 10_000,
  },
  {
    key: "video04",
    preferred: "demo/verdant/videos/shot-04.mp4",
    title: ["Shot 04 · Elara's Resolve (MP4)", "Shot 04 · Tekad Elara (MP4)"],
    folder: ["Clips", "Klip Video"],
    kind: "video",
    mime: "video/mp4",
    width: 1280,
    height: 720,
    durationMs: 10_000,
  },
  {
    key: "video05",
    preferred: "demo/verdant/videos/shot-05.mp4",
    title: ["Shot 05 · Shadow in the Mist (MP4)", "Shot 05 · Bayangan di Balik Kabut (MP4)"],
    folder: ["Clips", "Klip Video"],
    kind: "video",
    mime: "video/mp4",
    width: 1280,
    height: 720,
    durationMs: 10_000,
  },
  {
    key: "video06",
    preferred: "demo/verdant/videos/shot-06.mp4",
    title: ["Shot 06 · Mistwood Stream Trail (MP4)", "Shot 06 · Aliran Hutan Kabut (MP4)"],
    folder: ["Clips", "Klip Video"],
    kind: "video",
    mime: "video/mp4",
    width: 1280,
    height: 720,
    durationMs: 10_000,
  },
  {
    key: "video07",
    preferred: "demo/verdant/videos/shot-07.mp4",
    title: ["Shot 07 · The Root Sanctuary (MP4)", "Shot 07 · Gerbang Akar Purba (MP4)"],
    folder: ["Clips", "Klip Video"],
    kind: "video",
    mime: "video/mp4",
    width: 1280,
    height: 720,
    durationMs: 10_000,
  },
  {
    key: "video08",
    preferred: "demo/verdant/videos/shot-08.mp4",
    title: ["Shot 08 · Amber Key Resonance (MP4)", "Shot 08 · Resonansi Kunci Ambar (MP4)"],
    folder: ["Clips", "Klip Video"],
    kind: "video",
    mime: "video/mp4",
    width: 1280,
    height: 720,
    durationMs: 10_000,
  },
];

const audioSpecs: readonly MediaFileSpec[] = [
  {
    key: "ambientScore",
    fallback: "demo/verdant/ambient-score.mp3",
    title: ["Twilight Canopy · Ambient Score", "Kanopi Senja · Musik Latar"],
    folder: ["Audio", "Audio"],
    kind: "audio",
    mime: "audio/mpeg",
    durationMs: 48_260,
  },
  {
    key: "forestAmbience",
    fallback: "demo/verdant/forest-ambience.mp3",
    title: ["Mistwood Stream & Breeze · Ambience", "Aliran & Angin Hutan · Ambience"],
    folder: ["Audio", "Audio"],
    kind: "audio",
    mime: "audio/mpeg",
    durationMs: 48_180,
  },
];

async function resolvePublicFile(spec: MediaFileSpec): Promise<string | null> {
  const root = join(process.cwd(), "public");
  if (spec.preferred) {
    const preferredPath = join(root, spec.preferred);
    const exists = await access(preferredPath).then(() => true).catch(() => false);
    if (exists) return preferredPath;
  }
  if (spec.fallback) {
    const fallbackPath = join(root, spec.fallback);
    const exists = await access(fallbackPath).then(() => true).catch(() => false);
    if (exists) return fallbackPath;
  }
  return null;
}

async function copyAsset(
  tx: Transaction,
  ownerId: string,
  projectId: string,
  limits: PlanLimits,
  indonesian: boolean,
  written: string[],
  spec: MediaFileSpec,
): Promise<string | null> {
  const sourcePath = await resolvePublicFile(spec);
  if (!sourcePath) return null;

  const bytes = await readFile(sourcePath);
  const id = await reserveImageBytes(tx, ownerId, projectId, bytes.length, limits, undefined, spec.kind, "upload");
  const { original } = await assetFiles(ownerId, projectId, spec.kind, id, true);

  try {
    await writeFile(original, bytes, { flag: "wx", mode: 0o640 });
    written.push(original);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) written.push(original);
    throw error;
  }

  let width = spec.width ?? null;
  let height = spec.height ?? null;
  let mime = spec.mime ?? "image/webp";

  if (spec.kind === "image") {
    const meta = await sharp(bytes).metadata();
    width = meta.width ?? null;
    height = meta.height ?? null;
    mime = meta.format === "png" ? "image/png" : meta.format === "jpeg" ? "image/jpeg" : "image/webp";
  }

  const now = new Date();
  await tx.update(storedImages).set({
    mime,
    bytes: bytes.length,
    width,
    height,
    durationMs: spec.durationMs ?? null,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    originalName: sourcePath.split("/").at(-1) ?? spec.key,
    title: spec.title[indonesian ? 1 : 0],
    folder: spec.folder[indonesian ? 1 : 0],
    tags: ["verdant"],
    readyAt: now,
    approvedAt: now,
  }).where(eq(storedImages.id, id));

  return id;
}

export type VerdantCharacterRefSlot = "front" | "back" | "sideLeft" | "bodyDetail" | "outfitDetail";

export type VerdantDemoMedia = {
  cover: string;
  characters: { elara: string; bram: string; kaelen: string };
  characterRefs: Record<"elara" | "bram" | "kaelen", Record<VerdantCharacterRefSlot, string>>;
  locations: { crossing: string; observatory: string; archive: string };
  shotImages: string[];
  shotVideos: Array<string | null>;
  ambientScore: string;
  forestAmbience: string;
};

export async function copyDemoMedia(
  tx: Transaction,
  ownerId: string,
  projectId: string,
  limits: PlanLimits,
  indonesian: boolean,
  written: string[],
): Promise<VerdantDemoMedia> {
  const images = new Map<string, string>();
  for (const spec of imageSpecs) {
    const id = await copyAsset(tx, ownerId, projectId, limits, indonesian, written, spec);
    if (!id) throw new Error(`Missing required sample image: ${spec.key}`);
    images.set(spec.key, id);
  }

  for (const spec of characterRefSpecs) {
    const id = await copyAsset(tx, ownerId, projectId, limits, indonesian, written, spec);
    if (!id) throw new Error(`Missing required character reference image: ${spec.key}`);
    images.set(spec.key, id);
  }

  const shotVideos: Array<string | null> = [];
  for (const spec of videoSpecs) {
    shotVideos.push(await copyAsset(tx, ownerId, projectId, limits, indonesian, written, spec));
  }

  const audios = new Map<string, string>();
  for (const spec of audioSpecs) {
    const id = await copyAsset(tx, ownerId, projectId, limits, indonesian, written, spec);
    if (!id) throw new Error(`Missing required sample audio: ${spec.key}`);
    audios.set(spec.key, id);
  }

  const shotImages = [
    images.get("shot01")!,
    images.get("shot02")!,
    images.get("shot03")!,
    images.get("shot04")!,
    images.get("shot05")!,
    images.get("shot06")!,
    images.get("shot07")!,
    images.get("shot08")!,
  ];

  const characterRefs = {
    elara: {
      front: images.get("ref_elara_front")!,
      back: images.get("ref_elara_back")!,
      sideLeft: images.get("ref_elara_sideLeft")!,
      bodyDetail: images.get("ref_elara_bodyDetail")!,
      outfitDetail: images.get("ref_elara_outfitDetail")!,
    },
    bram: {
      front: images.get("ref_bram_front")!,
      back: images.get("ref_bram_back")!,
      sideLeft: images.get("ref_bram_sideLeft")!,
      bodyDetail: images.get("ref_bram_bodyDetail")!,
      outfitDetail: images.get("ref_bram_outfitDetail")!,
    },
    kaelen: {
      front: images.get("ref_kaelen_front")!,
      back: images.get("ref_kaelen_back")!,
      sideLeft: images.get("ref_kaelen_sideLeft")!,
      bodyDetail: images.get("ref_kaelen_bodyDetail")!,
      outfitDetail: images.get("ref_kaelen_outfitDetail")!,
    },
  };

  return {
    cover: shotImages[0],
    characters: {
      elara: images.get("charElara")!,
      bram: images.get("charBram")!,
      kaelen: images.get("charKaelen")!,
    },
    characterRefs,
    locations: {
      crossing: shotImages[0],
      observatory: images.get("locObservatory")!,
      archive: images.get("locArchive")!,
    },
    shotImages,
    shotVideos,
    ambientScore: audios.get("ambientScore")!,
    forestAmbience: audios.get("forestAmbience")!,
  };
}
