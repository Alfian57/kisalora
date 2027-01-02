import "server-only";
import { execFile as execFileCallback } from "node:child_process";
import { readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import yazl from "yazl";
import { getDatabase } from "@/db/client";
import { storedImages, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { createScratchSubdir, materializeAsset } from "@/modules/asset/storage";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { audioFilter, seconds } from "@/modules/render/filters";
import { durationMs as totalDurationMs, sourceSpanMs, type Clip } from "@/modules/timeline/composition";
import { readTimeline } from "@/modules/timeline/service";
import { captionClipsToSrt } from "@/modules/timeline/srt";
import { getUniverseRole, universeAccessCondition } from "@/modules/universe/service";
import { buildCmx3600Edl, buildFcpxmlV110, type NleAssetMeta } from "./nle-export-core";

const execFile = promisify(execFileCallback);
const MAX_MEDIA_BYTES = 85 * 1024 * 1024;

function extForMime(mime: string | null | undefined, assetType: string): string {
  if (mime?.includes("png")) return "png";
  if (mime?.includes("webp")) return "webp";
  if (mime?.includes("jpeg") || mime?.includes("jpg")) return "jpg";
  if (mime?.includes("wav")) return "wav";
  if (mime?.includes("mpeg") || mime?.includes("mp3")) return "mp3";
  if (mime?.includes("webm")) return "webm";
  if (assetType === "audio") return "mp3";
  if (assetType === "image") return "png";
  return "mp4";
}

function safeName(raw: string, fallback: string): string {
  const clean = raw.trim().replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64);
  return clean || fallback;
}

async function mixStemWav(
  workDir: string,
  stemName: string,
  clips: Clip[],
  compositionDurationMs: number,
  tracksById: Map<string, { gain: number; muted: boolean }>,
  filePathByAssetId: Map<string, { path: string; assetType: string }>,
): Promise<Buffer | null> {
  const active = clips.filter((c) => {
    const tr = tracksById.get(c.trackId);
    const src = c.assetId ? filePathByAssetId.get(c.assetId) : undefined;
    return Boolean(src) && (src!.assetType === "audio" || src!.assetType === "video") && !c.muted && !c.disabled && !tr?.muted;
  });
  if (active.length === 0 || compositionDurationMs <= 0) return null;

  const args: string[] = [
    "-nostdin", "-y", "-protocol_whitelist", "file,pipe",
    "-f", "lavfi", "-t", seconds(compositionDurationMs), "-i", "anullsrc=r=48000:cl=stereo",
  ];
  const filters: string[] = ["[0:a]anull[base]"];
  const mixInputs: string[] = ["[base]"];

  active.slice(0, 32).forEach((clip, idx) => {
    const inputIdx = idx + 1;
    const src = filePathByAssetId.get(clip.assetId!)!;
    const track = tracksById.get(clip.trackId) ?? { gain: 1, muted: false };
    args.push("-protocol_whitelist", "file,pipe", "-ss", seconds(clip.sourceMs), "-t", seconds(sourceSpanMs(clip)), "-i", src.path);
    filters.push(
      audioFilter(
        clip,
        { id: clip.trackId, locked: false, hidden: false, muted: track.muted, solo: false, gain: track.gain },
        inputIdx,
      ),
    );
    mixInputs.push(`[sound${inputIdx}]`);
  });

  filters.push(`${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:normalize=0,alimiter=limit=0.95[stem]`);
  const outPath = join(workDir, `${stemName}.wav`);
  args.push(
    "-filter_complex", filters.join(";"),
    "-map", "[stem]",
    "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2",
    "-t", seconds(compositionDurationMs),
    outPath,
  );
  try {
    await execFile("ffmpeg", args, { timeout: 45_000, maxBuffer: 512_000 });
    return await readFile(outPath);
  } catch {
    return null;
  }
}

/**
 * 0-Credit NLE Pro Export Pack:
 * Builds a ready-to-import ZIP containing `timeline.fcpxml` (v1.10 for DaVinci Resolve / Premiere / FCP),
 * `timeline.edl` (CMX 3600), `captions.srt`, separated 48kHz WAV audio stems (`dialogue.wav`, `sfx.wav`, `bgm.wav`),
 * and optional relinkable media files under `media/`.
 */
export async function buildNleExportZip(
  actorId: string,
  storyId: string,
  options?: { includeMedia?: boolean; includeAudioStems?: boolean },
): Promise<{ fileName: string; buffer: Buffer; clipCount: number; stemsIncluded: string[] }> {
  const db = getDatabase();
  const [storyRow] = await db
    .select({
      id: stories.id,
      title: stories.title,
      universeId: stories.universeId,
      ownerUserId: universes.ownerUserId,
    })
    .from(stories)
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(
      and(
        eq(stories.id, storyId),
        universeAccessCondition(actorId),
        isNull(stories.deletedAt),
        isNull(universes.deletedAt),
      ),
    )
    .limit(1);
  if (!storyRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const role = await getUniverseRole(actorId, storyRow.universeId);
  if (role !== "owner" && role !== "editor") {
    throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  }

  const effective = await db.transaction((tx) => readEffectivePlan(tx, storyRow.ownerUserId, new Date()));
  if (!effective.limits.sequencer) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }

  const timeline = await readTimeline(actorId, storyId);
  const comp = timeline.composition;
  const assetIds = [...new Set(comp.clips.map((c) => c.assetId).filter((id): id is string => Boolean(id)))];

  const assetRows = assetIds.length
    ? await db
        .select({
          id: storedImages.id,
          title: storedImages.title,
          originalName: storedImages.originalName,
          assetType: storedImages.assetType,
          mime: storedImages.mime,
          width: storedImages.width,
          height: storedImages.height,
          durationMs: storedImages.durationMs,
        })
        .from(storedImages)
        .where(
          and(
            inArray(storedImages.id, assetIds),
            eq(storedImages.universeId, storyRow.universeId),
            eq(storedImages.ownerUserId, storyRow.ownerUserId),
            isNotNull(storedImages.readyAt),
            isNull(storedImages.archivedAt),
          ),
        )
    : [];

  const metaById = new Map<string, NleAssetMeta>();
  for (const row of assetRows) {
    const ext = extForMime(row.mime, row.assetType);
    const stem = safeName(row.title || (row.originalName ?? "").replace(/\.[^.]+$/, ""), row.id.slice(0, 8));
    metaById.set(row.id, {
      id: row.id,
      fileName: `${stem}-${row.id.slice(0, 6)}.${ext}`,
      title: row.title || row.originalName || stem,
      assetType: row.assetType,
      width: row.width,
      height: row.height,
      durationMs: row.durationMs,
    });
  }

  const fcpxml = buildFcpxmlV110({ storyTitle: storyRow.title, composition: comp, assetMetaById: metaById });
  const edl = buildCmx3600Edl({ storyTitle: storyRow.title, composition: comp, assetMetaById: metaById });
  const srt = captionClipsToSrt(comp.clips);

  const workDir = await createScratchSubdir("kisalora-nle-");
  const cleanups: Array<() => Promise<void>> = [];
  const stemsIncluded: string[] = [];

  try {
    const filePathByAssetId = new Map<string, { path: string; assetType: string }>();
    const needMedia = options?.includeMedia !== false || options?.includeAudioStems !== false;
    if (needMedia) {
      for (const row of assetRows) {
        try {
          const mat = await materializeAsset(storyRow.ownerUserId, storyRow.universeId, row.assetType, row.id);
          cleanups.push(mat.cleanup);
          filePathByAssetId.set(row.id, { path: mat.path, assetType: row.assetType });
        } catch {
          // Skip unavailable asset cleanly
        }
      }
    }

    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.from(fcpxml, "utf8"), "timeline.fcpxml");
    zip.addBuffer(Buffer.from(edl, "utf8"), "timeline.edl");
    if (srt.trim()) {
      zip.addBuffer(Buffer.from(srt, "utf8"), "captions.srt");
    }
    zip.addBuffer(
      Buffer.from(
        [
          `Kisalora NLE Pro Export Pack — ${storyRow.title}`,
          "",
          "How to import:",
          "1. DaVinci Resolve: File -> Import -> Timeline -> select timeline.fcpxml (point media search to ./media/).",
          "2. Adobe Premiere Pro / Final Cut Pro: Import timeline.fcpxml or timeline.edl and relink ./media/.",
          "3. Separated 48kHz WAV Stems (when present): ./stems/dialogue.wav, ./stems/sfx.wav, ./stems/bgm.wav.",
          "4. Subtitles: Import ./captions.srt onto your NLE subtitle track.",
          "",
        ].join("\n"),
        "utf8",
      ),
      "README-NLE-IMPORT.txt",
    );

    if (options?.includeAudioStems !== false) {
      const dur = totalDurationMs(comp);
      const tracksById = new Map(comp.tracks.map((t) => [t.id, { gain: t.gain, muted: t.muted }]));
      const stemDefs: Array<{ name: string; tracks: string[] }> = [
        { name: "dialogue", tracks: ["A1", "A2"] },
        { name: "sfx", tracks: ["A3"] },
        { name: "bgm", tracks: ["A4"] },
      ];
      for (const def of stemDefs) {
        const stemClips = comp.clips.filter((c) => def.tracks.includes(c.trackId));
        const wav = await mixStemWav(workDir, def.name, stemClips, dur, tracksById, filePathByAssetId);
        if (wav && wav.length > 44) {
          zip.addBuffer(wav, `stems/${def.name}.wav`);
          stemsIncluded.push(def.name);
        }
      }
    }

    if (options?.includeMedia !== false) {
      let mediaBytes = 0;
      for (const [id, meta] of metaById.entries()) {
        const src = filePathByAssetId.get(id);
        if (!src) continue;
        const st = await stat(src.path).catch(() => null);
        if (!st || mediaBytes + st.size > MAX_MEDIA_BYTES) continue;
        mediaBytes += st.size;
        zip.addFile(src.path, `media/${meta.fileName}`);
      }
    }

    const buffer = await new Promise<Buffer>((resolveBuf, rejectBuf) => {
      const chunks: Buffer[] = [];
      zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
      zip.outputStream.on("end", () => resolveBuf(Buffer.concat(chunks)));
      zip.outputStream.on("error", rejectBuf);
      zip.end();
    });

    const slug = safeName(storyRow.title.toLowerCase(), "kisalora-story");
    return {
      fileName: `${slug}-nle-pack.zip`,
      buffer,
      clipCount: comp.clips.length,
      stemsIncluded,
    };
  } finally {
    await Promise.all(cleanups.map((fn) => fn().catch(() => undefined)));
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
