import "server-only";
import { execFile as execFileCallback } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  characters,
  characterVersions,
  dialogueLines,
  locations,
  locationVersions,
  scenes,
  shots,
  storedImages,
  stories,
  storyTimelines,
  universes,
  voiceProfiles,
  voiceProfileVersions,
  worldRecords,
  worldRecordVersions,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getScratchDir, getStorageBackend, getStorageDiskThresholds, getStorageRoot } from "@/lib/config";
import { commitAssetBuffer, deleteStoredObject } from "@/modules/asset/storage";
import { userMediaObjectKey } from "@/modules/asset/storage-adapter";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import { enforceAccountCapacity, enforceCount, readEffectivePlan } from "@/modules/plans/entitlements";
import { shotProduction, type ShotProduction } from "@/modules/story/production";
import { compositionSchema } from "@/modules/timeline/composition";
import { normalizeCreativeConfig, universeCreativeConfigSchema } from "@/modules/universe/creative-config";
import { readZipArchive } from "./zip-reader";

const execFile = promisify(execFileCallback);

const MAX_IMPORT_ZIP_BYTES = 250_000_000; // 250 MB
const MAX_MEDIA_DURATION_MS = 3_600_000; // 60 min ceiling

const ffprobeOutputSchema = z.object({
  format: z.object({
    format_name: z.string().optional(),
    duration: z.string().optional(),
  }).optional(),
  streams: z.array(z.object({
    codec_type: z.string().optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
  })).default([]),
});

async function probeMediaBuffer(
  type: "audio" | "video",
  data: Buffer,
  declaredMime: string,
): Promise<{ mime: string; width: number | null; height: number | null; durationMs: number }> {
  const scratchBase = getScratchDir();
  await mkdir(scratchBase, { recursive: true, mode: 0o750 });
  const tempDir = await mkdtemp(join(scratchBase, "kisalora-import-probe-"));
  const tempFile = join(tempDir, "media.bin");
  try {
    await writeFile(tempFile, data, { mode: 0o600 });
    const { stdout } = await execFile(
      "ffprobe",
      [
        "-v", "error",
        "-protocol_whitelist", "file,pipe",
        "-show_entries", "format=format_name,duration:stream=codec_type,width,height",
        "-of", "json",
        tempFile,
      ],
      { timeout: 15_000, maxBuffer: 512_000 },
    );
    const parsed = ffprobeOutputSchema.parse(JSON.parse(stdout) as unknown);
    const formatNames = (parsed.format?.format_name ?? "").toLowerCase().split(",");
    const durationSec = Number(parsed.format?.duration);
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      throw new ApiError(400, "INVALID_MEDIA", "errors.validation");
    }
    const durationMs = Math.min(MAX_MEDIA_DURATION_MS, Math.max(100, Math.round(durationSec * 1000)));

    if (type === "audio") {
      const hasAudio = parsed.streams.some((s) => s.codec_type === "audio");
      if (!hasAudio) throw new ApiError(400, "INVALID_MEDIA", "errors.validation");
      let mime = "audio/mpeg";
      if (formatNames.includes("wav")) mime = "audio/wav";
      else if (formatNames.some((f) => f === "mov" || f === "mp4" || f === "m4a")) mime = "audio/mp4";
      else if (formatNames.includes("aac")) mime = "audio/aac";
      else if (formatNames.includes("mp3")) mime = "audio/mpeg";
      else if (ALLOWED_MIMES.audio.includes(declaredMime)) mime = declaredMime;
      else throw new ApiError(400, "INVALID_MEDIA", "errors.validation");
      return { mime, width: null, height: null, durationMs };
    }

    const videoStream = parsed.streams.find((s) => s.codec_type === "video" && s.width && s.height);
    if (!videoStream || !videoStream.width || !videoStream.height) {
      throw new ApiError(400, "INVALID_MEDIA", "errors.validation");
    }
    let mime = "video/mp4";
    if (formatNames.some((f) => f === "webm" || f === "matroska")) mime = "video/webm";
    else if (formatNames.some((f) => f === "mp4" || f === "mov" || f === "isom")) mime = "video/mp4";
    else throw new ApiError(400, "INVALID_MEDIA", "errors.validation");
    return { mime, width: videoStream.width, height: videoStream.height, durationMs };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "INVALID_MEDIA", "errors.validation");
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

const importedAssetMetaSchema = z.object({
  id: z.string().min(1),
  name: z.string().nullable().optional(),
  title: z.string().max(120).optional(),
  folder: z.string().max(80).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  type: z.enum(["image", "audio", "video"]),
  mime: z.string().max(40).nullable().optional(),
  bytes: z.number().int().positive().optional(),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
  durationMs: z.number().int().positive().nullable().optional(),
  sha256: z.string().max(64).nullable().optional(),
  approved: z.boolean().optional(),
  path: z.string().min(1).max(240),
});

const importedCharacterVersionSchema = z.object({
  id: z.string().optional(),
  version: z.number().int().positive().default(1),
  label: z.string().max(80).optional(),
  identity: z.string().default(""),
  appearance: z.string().optional(),
  imageId: z.string().nullable().optional(),
});

const importedCharacterSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(120),
  versions: z.array(importedCharacterVersionSchema).max(20).optional(),
  identity: z.string().optional(),
  appearance: z.string().optional(),
  imageId: z.string().nullable().optional(),
});

const importedLocationVersionSchema = z.object({
  id: z.string().optional(),
  version: z.number().int().positive().default(1),
  description: z.string().default(""),
  imageId: z.string().nullable().optional(),
});

const importedLocationSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(120),
  versions: z.array(importedLocationVersionSchema).max(20).optional(),
  description: z.string().optional(),
  imageId: z.string().nullable().optional(),
});

const importedWorldRecordSchema = z.object({
  kind: z.string().trim().min(1).max(48),
  versions: z.array(
    z.object({
      version: z.number().int().positive().default(1),
      title: z.string().trim().min(1).max(120),
      description: z.string().default(""),
      referenceId: z.string().nullable().optional(),
    }),
  ).min(1).max(20),
});

const importedDialogueSchema = z.object({
  speaker: z.string().trim().min(1).max(120),
  text: z.string().trim().min(1).max(2000),
  spokenLanguage: z.string().trim().min(2).max(35).default("en"),
  voiceProfileCode: z.string().trim().min(1).max(80).default("default"),
  voiceProfileVersion: z.number().int().positive().default(1),
  audioId: z.string().nullable().optional(),
  startMs: z.number().int().nonnegative().default(0),
  endMs: z.number().int().positive().default(2000),
});

const importedShotSchema = z.object({
  id: z.string().optional(),
  position: z.number().int().nonnegative().optional(),
  title: z.string().trim().min(1).max(120),
  action: z.string().default(""),
  visualPrompt: z.string().optional(),
  prompt: z.string().optional(),
  camera: z.string().max(160).optional(),
  durationMs: z.number().int().positive().max(600_000).default(4000),
  characterVersionId: z.string().nullable().optional(),
  production: z.record(z.string(), z.unknown()).optional(),
  dialogue: z.array(importedDialogueSchema).max(50).optional(),
});

const importedSceneSchema = z.object({
  position: z.number().int().nonnegative().optional(),
  title: z.string().trim().min(1).max(120),
  summary: z.string().optional(),
  transition: z.string().optional(),
  locationVersionId: z.string().nullable().optional(),
  shots: z.array(importedShotSchema).max(60).optional(),
});

const importedStorySchema = z.object({
  title: z.string().trim().min(1).max(120),
  synopsis: z.string().optional(),
  narrative: z.string().optional(),
  style: z.string().max(160).optional(),
  language: z.string().trim().min(2).max(35).default("en"),
  timeline: z.object({ composition: z.unknown() }).nullable().optional(),
  scenes: z.array(importedSceneSchema).max(150).optional(),
});

const importedVoiceProfileSchema = z.object({
  name: z.string().trim().min(1).max(100),
  code: z.string().trim().min(1).max(80),
  versions: z.array(
    z.object({
      version: z.number().int().positive().default(1),
      providerVoiceId: z.string().trim().min(1).max(80).default("Rachel"),
      language: z.string().trim().min(2).max(35).default("en"),
      style: z.string().trim().max(80).default("neutral"),
      pace: z.enum(["slow", "normal", "fast"]).default("normal"),
      pitch: z.enum(["low", "normal", "high"]).default("normal"),
      notes: z.string().default(""),
    }),
  ).min(1).max(15),
});

const portableManifestSchema = z.object({
  schemaVersion: z.literal(1),
  project: z.object({
    universe: z.object({
      name: z.string().trim().min(1).max(120),
      description: z.string().max(4000).default(""),
      genre: z.string().max(80).default(""),
      projectLanguage: z.string().trim().min(2).max(35).default("en"),
      coverAssetId: z.string().nullable().optional(),
      creativeConfig: z.unknown().optional(),
    }),
    characters: z.array(importedCharacterSchema).max(100).optional(),
    locations: z.array(importedLocationSchema).max(100).optional(),
    references: z.object({
      characters: z.array(importedCharacterSchema).max(100).optional(),
      locations: z.array(importedLocationSchema).max(100).optional(),
    }).optional(),
    world: z.array(importedWorldRecordSchema).max(100).optional(),
    voiceProfiles: z.array(importedVoiceProfileSchema).max(50).optional(),
    stories: z.array(importedStorySchema).max(50).optional(),
  }),
  assets: z.array(importedAssetMetaSchema).max(200).default([]),
});

const ALLOWED_MIMES: Record<"image" | "audio" | "video", readonly string[]> = {
  image: ["image/png", "image/jpeg", "image/webp"],
  audio: ["audio/mpeg", "audio/wav", "audio/mp4", "audio/aac"],
  video: ["video/mp4", "video/webm"],
};

export async function importPortableProjectZip(
  ownerId: string,
  zipBuffer: Buffer,
  options?: { nameOverride?: string },
) {
  if (!zipBuffer.length) {
    throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  }
  if (zipBuffer.length > MAX_IMPORT_ZIP_BYTES) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
  }

  let entries;
  try {
    entries = readZipArchive(zipBuffer);
  } catch {
    throw new ApiError(400, "INVALID_ARCHIVE", "errors.validation");
  }

  const manifestEntry = entries.get("manifest.json");
  if (!manifestEntry) {
    throw new ApiError(400, "MISSING_MANIFEST", "errors.validation");
  }

  let manifest: z.infer<typeof portableManifestSchema>;
  try {
    manifest = portableManifestSchema.parse(JSON.parse(manifestEntry.data.toString("utf8")) as unknown);
  } catch {
    throw new ApiError(400, "INVALID_MANIFEST", "errors.validation");
  }

  const charList = manifest.project.characters ?? manifest.project.references?.characters ?? [];
  const locList = manifest.project.locations ?? manifest.project.references?.locations ?? [];
  const storyList = manifest.project.stories ?? [];
  const worldList = manifest.project.world ?? [];
  const voiceList = manifest.project.voiceProfiles ?? [];

  // Pre-validate included media payloads before opening DB transaction
  const preparedMedia: Array<{
    oldId: string;
    meta: z.infer<typeof importedAssetMetaSchema>;
    data: Buffer;
    mime: string;
    sha256: string;
    width: number | null;
    height: number | null;
    durationMs: number | null;
  }> = [];

  for (const assetMeta of manifest.assets) {
    const fileEntry = entries.get(assetMeta.path);
    if (!fileEntry || fileEntry.data.length === 0) continue;
    const sha256 = createHash("sha256").update(fileEntry.data).digest("hex");
    if (assetMeta.sha256 && assetMeta.sha256.toLowerCase() !== sha256) {
      throw new ApiError(400, "CHECKSUM_MISMATCH", "errors.validation");
    }

    let mime = assetMeta.mime ?? "";
    let width: number | null = assetMeta.width ?? null;
    let height: number | null = assetMeta.height ?? null;
    let durationMs: number | null = assetMeta.durationMs ?? null;

    if (assetMeta.type === "image") {
      let info;
      try {
        info = await sharp(fileEntry.data, { limitInputPixels: 24_000_000 }).metadata();
      } catch {
        throw new ApiError(400, "INVALID_MEDIA", "errors.validation");
      }
      if (!info.width || !info.height || !["png", "jpeg", "webp"].includes(info.format ?? "")) {
        throw new ApiError(400, "INVALID_MEDIA", "errors.validation");
      }
      mime = info.format === "jpeg" ? "image/jpeg" : `image/${info.format}`;
      width = info.width;
      height = info.height;
      durationMs = null;
    } else if (assetMeta.type === "audio" || assetMeta.type === "video") {
      const probed = await probeMediaBuffer(assetMeta.type, fileEntry.data, mime);
      mime = probed.mime;
      width = probed.width;
      height = probed.height;
      durationMs = probed.durationMs;
    }

    preparedMedia.push({
      oldId: assetMeta.id,
      meta: assetMeta,
      data: fileEntry.data,
      mime,
      sha256,
      width,
      height,
      durationMs,
    });
  }

  const totalImportBytes = preparedMedia.reduce((sum, m) => sum + m.data.length, 0);
  const writtenKeys: string[] = [];
  const db = getDatabase();
  const now = new Date();

  try {
    return await db.transaction(async (tx) => {
      await lockVerifiedOwner(tx, ownerId);
      const { limits } = await readEffectivePlan(tx, ownerId, now);
      await enforceAccountCapacity(tx, ownerId, limits);

      const [{ universeCount }] = await tx
        .select({ universeCount: count() })
        .from(universes)
        .where(and(eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)));
      enforceCount(universeCount, limits.universes);

      if (charList.length > limits.characters || locList.length > limits.locations || storyList.length > limits.stories) {
        throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
      }
      for (const story of storyList) {
        const storyScenes = story.scenes ?? [];
        if (storyScenes.length > limits.scenes) {
          throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
        }
        for (const scene of storyScenes) {
          if ((scene.shots ?? []).length > limits.shots) {
            throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
          }
        }
      }

      await tx.execute(sql`SELECT pg_advisory_xact_lock(382414034)`);
      const existingBytesRows = await tx
        .select({ bytes: storedImages.bytes })
        .from(storedImages)
        .innerJoin(universes, eq(universes.id, storedImages.universeId))
        .where(and(eq(storedImages.ownerUserId, ownerId), isNull(universes.deletedAt)));
      const usedBytes = existingBytesRows.reduce((sum, r) => sum + r.bytes, 0);
      if (usedBytes + totalImportBytes > limits.storageBytes) {
        throw new ApiError(403, "STORAGE_LIMIT_REACHED", "errors.storageLimit");
      }

      if (totalImportBytes > 0) {
        const [{ reserved, totalStored }] = await tx
          .select({
            reserved: sql<number>`coalesce(sum(${storedImages.bytes}) FILTER (WHERE ${storedImages.readyAt} IS NULL), 0)`.mapWith(Number),
            totalStored: sql<number>`coalesce(sum(${storedImages.bytes}), 0)`.mapWith(Number),
          })
          .from(storedImages)
          .innerJoin(universes, eq(universes.id, storedImages.universeId))
          .where(isNull(universes.deletedAt));

        const { maxDiskBytes, minFreeBytes } = getStorageDiskThresholds();
        if (maxDiskBytes !== null && totalStored + totalImportBytes > maxDiskBytes) {
          throw new ApiError(503, "STORAGE_UNAVAILABLE", "errors.storageUnavailable");
        }
        const backend = getStorageBackend();
        const checkPath = backend === "s3" ? getScratchDir() : getStorageRoot();
        if (backend === "s3") {
          await mkdir(checkPath, { recursive: true, mode: 0o750 }).catch(() => undefined);
        }
        const disk = await statfs(checkPath, { bigint: true }).catch(() => null);
        if (!disk) throw new ApiError(503, "STORAGE_UNAVAILABLE", "errors.storageUnavailable");
        const available = disk.bavail * disk.bsize;
        const requiredHeadroom = backend === "s3"
          ? BigInt(totalImportBytes + Math.min(minFreeBytes, 256_000_000))
          : BigInt(reserved + totalImportBytes + minFreeBytes);
        const lowPercent = backend === "local" && available * BigInt(100) < disk.blocks * disk.bsize * BigInt(15);
        if (available < requiredHeadroom || lowPercent) {
          throw new ApiError(503, "STORAGE_UNAVAILABLE", "errors.storageUnavailable");
        }
      }

      const [createdUniverse] = await tx
        .insert(universes)
        .values({
          ownerUserId: ownerId,
          name: (options?.nameOverride?.trim() || manifest.project.universe.name).slice(0, 120),
          description: manifest.project.universe.description,
          genre: manifest.project.universe.genre,
          projectLanguage: manifest.project.universe.projectLanguage,
          creativeConfig: (() => {
            const parsedCfg = universeCreativeConfigSchema.safeParse(manifest.project.universe.creativeConfig);
            return normalizeCreativeConfig(parsedCfg.success ? parsedCfg.data : undefined);
          })(),
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      const universeId = createdUniverse!.id;

      // Persist media into active storage backend (strict local OR s3)
      const assetIdMap = new Map<string, string>();
      for (const item of preparedMedia) {
        const [insertedAsset] = await tx
          .insert(storedImages)
          .values({
            ownerUserId: ownerId,
            universeId,
            assetType: item.meta.type,
            renderSource: "upload",
            originalName: (item.meta.name || `imported-${item.oldId}`).slice(0, 180),
            title: (item.meta.title || item.meta.name || "Imported asset").slice(0, 120),
            folder: (item.meta.folder || "Imported").slice(0, 80),
            tags: item.meta.tags ?? ["imported"],
            mime: item.mime,
            bytes: item.data.length,
            sha256: item.sha256,
            width: item.width,
            height: item.height,
            durationMs: item.durationMs,
            readyAt: now,
            approvedAt: item.meta.approved === false ? null : now,
            createdAt: now,
          })
          .returning({ id: storedImages.id });

        const newAssetId = insertedAsset!.id;
        await commitAssetBuffer(ownerId, universeId, item.meta.type, newAssetId, item.data, item.mime);
        writtenKeys.push(userMediaObjectKey(ownerId, universeId, item.meta.type, newAssetId));
        assetIdMap.set(item.oldId, newAssetId);
      }

      if (manifest.project.universe.coverAssetId) {
        const mappedCover = assetIdMap.get(manifest.project.universe.coverAssetId);
        if (mappedCover) {
          await tx.update(universes).set({ coverAssetId: mappedCover }).where(eq(universes.id, universeId));
        }
      }

      // Voice profiles
      for (const vp of voiceList) {
        const [createdVp] = await tx
          .insert(voiceProfiles)
          .values({ universeId, name: vp.name, code: vp.code, createdAt: now, updatedAt: now })
          .returning();
        let activeVerId: string | null = null;
        for (const [idx, ver] of vp.versions.entries()) {
          const [createdVer] = await tx
            .insert(voiceProfileVersions)
            .values({
              profileId: createdVp!.id,
              version: ver.version || idx + 1,
              providerVoiceId: ver.providerVoiceId,
              language: ver.language,
              style: ver.style,
              pace: ver.pace,
              pitch: ver.pitch,
              notes: ver.notes,
              approvedAt: now,
              createdAt: now,
            })
            .returning({ id: voiceProfileVersions.id });
          activeVerId = createdVer!.id;
        }
        if (activeVerId) {
          await tx.update(voiceProfiles).set({ activeVersionId: activeVerId }).where(eq(voiceProfiles.id, createdVp!.id));
        }
      }

      // Characters & versions
      const charVersionMap = new Map<string, string>();
      for (const ch of charList) {
        const [createdChar] = await tx
          .insert(characters)
          .values({ universeId, name: ch.name, createdAt: now })
          .returning();
        const versions = ch.versions?.length
          ? ch.versions
          : [{ version: 1, identity: ch.identity ?? ch.name, appearance: ch.appearance ?? "", imageId: ch.imageId ?? null }];
        let lastVerId: string | null = null;
        for (const [idx, ver] of versions.entries()) {
          const [createdVer] = await tx
            .insert(characterVersions)
            .values({
              characterId: createdChar!.id,
              version: idx + 1,
              label: ver.label ?? "",
              identity: ver.identity || ch.name,
              appearance: ver.appearance ?? "",
              imageId: ver.imageId ? (assetIdMap.get(ver.imageId) ?? null) : null,
              approvedAt: now,
              createdAt: now,
            })
            .returning({ id: characterVersions.id });
          lastVerId = createdVer!.id;
          if (ver.id) charVersionMap.set(ver.id, createdVer!.id);
        }
        if (lastVerId) {
          await tx.update(characters).set({ activeVersionId: lastVerId }).where(eq(characters.id, createdChar!.id));
        }
      }

      // Locations & versions
      const locVersionMap = new Map<string, string>();
      for (const loc of locList) {
        const [createdLoc] = await tx
          .insert(locations)
          .values({ universeId, name: loc.name, createdAt: now })
          .returning();
        const versions = loc.versions?.length
          ? loc.versions
          : [{ version: 1, description: loc.description ?? loc.name, imageId: loc.imageId ?? null }];
        for (const [idx, ver] of versions.entries()) {
          const [createdVer] = await tx
            .insert(locationVersions)
            .values({
              locationId: createdLoc!.id,
              version: idx + 1,
              description: ver.description || loc.name,
              imageId: ver.imageId ? (assetIdMap.get(ver.imageId) ?? null) : null,
              approvedAt: now,
              createdAt: now,
            })
            .returning({ id: locationVersions.id });
          if (ver.id) locVersionMap.set(ver.id, createdVer!.id);
        }
      }

      // World records
      for (const rec of worldList) {
        const [createdRec] = await tx
          .insert(worldRecords)
          .values({ universeId, kind: rec.kind, activeVersion: rec.versions.length, createdAt: now })
          .returning();
        for (const [idx, ver] of rec.versions.entries()) {
          await tx.insert(worldRecordVersions).values({
            recordId: createdRec!.id,
            version: idx + 1,
            title: ver.title,
            description: ver.description,
            referenceId: ver.referenceId ? (assetIdMap.get(ver.referenceId) ?? null) : null,
            approvedAt: now,
            createdAt: now,
          });
        }
      }

      // Stories, scenes, shots, dialogue
      for (const st of storyList) {
        const [createdStory] = await tx
          .insert(stories)
          .values({
            universeId,
            title: st.title,
            synopsis: st.synopsis ?? "",
            narrative: st.narrative ?? "",
            style: st.style ?? "",
            language: st.language,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        const shotIdMap = new Map<string, string>();
        for (const [sceneIdx, sc] of (st.scenes ?? []).entries()) {
          const [createdScene] = await tx
            .insert(scenes)
            .values({
              storyId: createdStory!.id,
              position: sceneIdx + 1,
              title: sc.title,
              summary: sc.summary ?? "",
              transition: sc.transition ?? "",
              locationVersionId: sc.locationVersionId ? (locVersionMap.get(sc.locationVersionId) ?? null) : null,
              createdAt: now,
            })
            .returning();
          for (const [shotIdx, sh] of (sc.shots ?? []).entries()) {
            let remappedProd: ShotProduction = {};
            if (sh.production) {
              const rawProd = sh.production;
              const candidate: Record<string, unknown> = {};
              if (typeof rawProd.pictureId === "string") {
                candidate.pictureId = assetIdMap.get(rawProd.pictureId) ?? null;
              }
              if (typeof rawProd.videoId === "string") {
                candidate.videoId = assetIdMap.get(rawProd.videoId) ?? null;
              }
              if (Array.isArray(rawProd.takeIds)) {
                candidate.takeIds = rawProd.takeIds
                  .filter((id): id is string => typeof id === "string")
                  .map((id) => assetIdMap.get(id))
                  .filter((id): id is string => Boolean(id));
              }
              if (Array.isArray(rawProd.castVersionIds)) {
                candidate.castVersionIds = rawProd.castVersionIds
                  .filter((id): id is string => typeof id === "string")
                  .map((id) => charVersionMap.get(id))
                  .filter((id): id is string => Boolean(id));
              }
              for (const k of ["status", "notes", "framing", "movement", "lens", "lighting", "sound"] as const) {
                if (typeof rawProd[k] === "string") candidate[k] = rawProd[k];
              }
              const parsedProd = shotProduction.safeParse(candidate);
              if (parsedProd.success) remappedProd = parsedProd.data;
            }
            const [createdShot] = await tx
              .insert(shots)
              .values({
                sceneId: createdScene!.id,
                position: shotIdx + 1,
                title: sh.title,
                action: sh.action || sh.title,
                visualPrompt: sh.visualPrompt || sh.prompt || "",
                camera: sh.camera ?? "",
                durationMs: sh.durationMs,
                characterVersionId: sh.characterVersionId ? (charVersionMap.get(sh.characterVersionId) ?? null) : null,
                production: remappedProd,
                createdAt: now,
              })
              .returning();
            if (sh.id && createdShot) {
              shotIdMap.set(sh.id, createdShot.id);
            }
            for (const dlg of sh.dialogue ?? []) {
              const safeEnd = Math.max(dlg.startMs + 100, Math.min(dlg.endMs, sh.durationMs));
              if (safeEnd <= dlg.startMs) continue;
              await tx.insert(dialogueLines).values({
                storyId: createdStory!.id,
                shotId: createdShot!.id,
                speaker: dlg.speaker,
                text: dlg.text,
                spokenLanguage: dlg.spokenLanguage,
                voiceProfileCode: dlg.voiceProfileCode,
                voiceProfileVersion: dlg.voiceProfileVersion,
                audioId: dlg.audioId ? (assetIdMap.get(dlg.audioId) ?? null) : null,
                startMs: dlg.startMs,
                endMs: safeEnd,
                createdAt: now,
                updatedAt: now,
              });
            }
          }
        }
        if (st.timeline?.composition) {
          const parsedComp = compositionSchema.safeParse(st.timeline.composition);
          if (parsedComp.success) {
            const remappedClips = parsedComp.data.clips.flatMap((clip) => {
              const mappedAssetId = clip.assetId ? (assetIdMap.get(clip.assetId) ?? null) : null;
              if (clip.assetId && !mappedAssetId) return [];
              const mappedShotId = clip.shotId ? (shotIdMap.get(clip.shotId) ?? null) : null;
              return [{
                ...clip,
                id: randomUUID(),
                assetId: mappedAssetId,
                shotId: mappedShotId,
              }];
            });
            await tx.insert(storyTimelines).values({
              storyId: createdStory!.id,
              revision: 1,
              composition: { ...parsedComp.data, clips: remappedClips },
              updatedBy: ownerId,
              updatedAt: now,
            });
          }
        }
      }

      return {
        universe: createdUniverse!,
        importedCounts: {
          assets: preparedMedia.length,
          characters: charList.length,
          locations: locList.length,
          stories: storyList.length,
          worldRecords: worldList.length,
          voiceProfiles: voiceList.length,
        },
      };
    });
  } catch (error) {
    // Rollback any objects written to active storage backend (local or s3)
    await Promise.allSettled(writtenKeys.map((key) => deleteStoredObject(key)));
    throw error;
  }
}
