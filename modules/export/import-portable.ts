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
  characterRelationships,
  characterReferenceSlots,
  referenceSlots,
  dialogueLines,
  locations,
  locationVersions,
  locationConnections,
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
import { getImportPortableMaxBytes, getScratchDir, getStorageBackend, getStorageDiskThresholds, getStorageRoot } from "@/lib/config";
import { commitAssetBuffer, deleteStoredObject } from "@/modules/asset/storage";
import { userMediaObjectKey } from "@/modules/asset/storage-adapter";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import { enforceAccountCapacity, enforceCount, readEffectivePlan } from "@/modules/plans/entitlements";
import { characterProfile, locationDetails, shotProduction, type ShotProduction } from "@/modules/story/production";
import { compositionSchema } from "@/modules/timeline/composition";
import { normalizeCreativeConfig, universeCreativeConfigSchema } from "@/modules/universe/creative-config";
import { readZipArchive } from "./zip-reader";
import { portableAssetReferences, portableOmission } from "./portable-coverage";
import { characterPersonaSchema } from "@/modules/story/persona";
import { relationshipInput } from "@/modules/story/relationship-contracts";
import { locationConnectionInput, placeProfileSchema } from "@/modules/world/place-contracts";
import { worldProfileSchema } from "@/modules/world/world-profile";
import { recordInput } from "@/modules/world/contracts";


const execFile = promisify(execFileCallback);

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
  archived: z.boolean().optional(),
  renderSource: z.string().max(16).optional(),
  parentAssetId: z.string().nullable().optional(),
  originPrompt: z.string().optional(),
  originProvider: z.string().max(120).optional(),
  path: z.string().min(1).max(240),
});

const approvalDate = z.iso.datetime().nullable().optional();
const versionFields = { approvedAt: approvalDate, id: z.string().optional() };
const importedCharacterVersionSchema = z.object({
  ...versionFields,
  profile: characterProfile.optional(),
  version: z.number().int().positive().default(1),
  label: z.string().max(80).optional(),
  identity: z.string().default(""),
  appearance: z.string().optional(),
  imageId: z.string().nullable().optional(),
});

const importedCharacterSchema = z.object({
  versionId: z.string().optional(),
  version: z.number().int().positive().optional(),
  profile: characterProfile.optional(),
  approvedAt: approvalDate,
  label: z.string().max(80).optional(),
  activeVersionId: z.string().nullable().optional(),
  voiceProfileId: z.string().nullable().optional(),
  persona: characterPersonaSchema.partial().optional(),
  graphX: z.number().int().nullable().optional(),
  graphY: z.number().int().nullable().optional(),
  id: z.string().optional(),
  name: z.string().trim().min(1).max(120),
  versions: z.array(importedCharacterVersionSchema).max(20).optional(),
  identity: z.string().optional(),
  appearance: z.string().optional(),
  imageId: z.string().nullable().optional(),
});

const importedLocationVersionSchema = z.object({
  ...versionFields,
  details: locationDetails.optional(),
  version: z.number().int().positive().default(1),
  description: z.string().default(""),
  imageId: z.string().nullable().optional(),
});

const importedLocationSchema = z.object({
  versionId: z.string().optional(),
  version: z.number().int().positive().optional(),
  details: locationDetails.optional(),
  approvedAt: approvalDate,
  placeProfile: placeProfileSchema.partial().optional(),
  mapX: z.number().int().nullable().optional(),
  mapY: z.number().int().nullable().optional(),
  id: z.string().optional(),
  name: z.string().trim().min(1).max(120),
  versions: z.array(importedLocationVersionSchema).max(20).optional(),
  description: z.string().optional(),
  imageId: z.string().nullable().optional(),
});

const recordDetails = recordInput.omit({ kind: true, title: true, description: true, referenceId: true }).partial().extend({
  material: z.string().optional(), source: z.string().optional(), era: z.string().optional(), base: z.string().optional(),
});
const importedWorldRecordSchema = z.object({
  id: z.string().optional(),
  activeVersion: z.number().int().positive().nullable().optional(),
  profile: worldProfileSchema.partial().optional(),
  archivedAt: approvalDate,
  kind: z.string().trim().min(1).max(48),
  versions: z.array(
    z.object({
      ...versionFields,
      details: recordDetails.optional(),
      version: z.number().int().positive().default(1),
      title: z.string().trim().min(1).max(120),
      description: z.string().default(""),
      referenceId: z.string().nullable().optional(),
    }),
  ).max(20),
});

const importedDialogueSchema = z.object({
  id: z.string().optional(),
  voiceProfileVersionId: z.string().nullable().optional(),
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
  production: shotProduction.optional(),
  tailFrameAssetId: z.string().nullable().optional(),
  continuityMeta: z.object({
    isBridgeShot: z.boolean().optional(),
    bridgeSourceSceneId: z.string().nullable().optional(),
    relayFromShotId: z.string().nullable().optional(),
    endFrameAssetId: z.string().nullable().optional(),
    screenDirection: z.enum(["left-to-right", "right-to-left", "toward-camera", "away-from-camera", "neutral"]).optional(),
    continuityWeave: z.string().optional(),
    autoSplitGroupId: z.string().nullable().optional(),
    autoSplitIndex: z.number().int().optional(),
    autoSplitTotal: z.number().int().optional(),
  }).optional(),
  dialogue: z.array(importedDialogueSchema).max(50).optional(),
});

const sceneState = z.object({
  outfit: z.string().optional(), props: z.string().optional(), time: z.string().optional(),
  condition: z.string().optional(), weather: z.string().optional(), lighting: z.string().optional(),
  mood: z.string().optional(), custom: z.record(z.string(), z.string()).optional(),
});
const importedSceneSchema = z.object({
  id: z.string().optional(),
  before: sceneState.optional(),
  after: sceneState.optional(),
  continuitySnapshot: z.object({
    cutGrammar: z.enum(["continuous", "j-cut", "l-cut", "match-cut", "dissolve", "fade-black", "time-skip"]).optional(),
    inheritedFromSceneId: z.string().nullable().optional(),
    bridgeArrivalNote: z.string().optional(),
    smoothnessScore: z.number().optional(),
    screenDirection: z.enum(["left-to-right", "right-to-left", "toward-camera", "away-from-camera", "neutral"]).optional(),
    lightingPalette: z.string().optional(),
    audioPreLapMs: z.number().optional(),
  }).optional(),
  position: z.number().int().nonnegative().optional(),
  title: z.string().trim().min(1).max(120),
  summary: z.string().optional(),
  transition: z.string().optional(),
  locationVersionId: z.string().nullable().optional(),
  shots: z.array(importedShotSchema).max(60).optional(),
});

const importedStorySchema = z.object({
  id: z.string().optional(),
  season: z.number().int().positive().nullable().optional(),
  episode: z.number().int().positive().nullable().optional(),
  title: z.string().trim().min(1).max(120),
  synopsis: z.string().optional(),
  narrative: z.string().optional(),
  style: z.string().max(160).optional(),
  language: z.string().trim().min(2).max(35).default("en"),
  timeline: z.object({ composition: z.unknown() }).nullable().optional(),
  scenes: z.array(importedSceneSchema).max(150).optional(),
});

const importedVoiceProfileSchema = z.object({
  id: z.string().optional(),
  activeVersionId: z.string().nullable().optional(),
  name: z.string().trim().min(1).max(100),
  code: z.string().trim().min(1).max(80),
  versions: z.array(
    z.object({
      ...versionFields,
      sampleAssetId: z.string().nullable().optional(),
      version: z.number().int().positive().default(1),
      providerVoiceId: z.string().trim().min(1).max(80).default("Rachel"),
      language: z.string().trim().min(2).max(35).default("en"),
      style: z.string().trim().max(80).default("neutral"),
      pace: z.enum(["slow", "normal", "fast"]).default("normal"),
      pitch: z.enum(["low", "normal", "high"]).default("normal"),
      notes: z.string().default(""),
    }),
  ).max(15),
});

export const portableManifestSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]),
  complete: z.boolean().optional(),
  omissions: z.array(portableOmission).optional(),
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
    relationships: z.array(z.record(z.string(), z.unknown())).optional(),
    connections: z.array(z.record(z.string(), z.unknown())).optional(),
    slots: z.array(z.object({
      versionId: z.string(), slot: z.enum(referenceSlots), assetId: z.string(), notes: z.string().max(500),
    })).optional(),
  }),
  assets: z.array(importedAssetMetaSchema).max(200).default([]),
});

const ALLOWED_MIMES: Record<"image" | "audio" | "video", readonly string[]> = {
  image: ["image/png", "image/jpeg", "image/webp"],
  audio: ["audio/mpeg", "audio/wav", "audio/mp4", "audio/aac"],
  video: ["video/mp4", "video/webm"],
};

function inspectPortableArchive(zipBuffer: Buffer) {
  if (!zipBuffer.length) {
    throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  }
  if (zipBuffer.length > getImportPortableMaxBytes()) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
  }

  let entries: ReturnType<typeof readZipArchive>;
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


  const omissions = [...(manifest.omissions ?? [])];
  const included = new Set<string>();
  const seen = new Set<string>();
  for (const asset of manifest.assets) {
    if (seen.has(asset.id)) throw new ApiError(400, "INVALID_MANIFEST", "errors.validation");
    seen.add(asset.id);
    if (entries.get(asset.path)?.data.length) included.add(asset.id);
    else omissions.push({ assetId: asset.id, title: asset.title || asset.name || asset.id, reason: "missing", references: [] });
  }
  for (const [assetId, references] of portableAssetReferences(manifest.project)) {
    if (!included.has(assetId) && !omissions.some((item) => item.assetId === assetId)) {
      omissions.push({ assetId, title: assetId, reason: "missing", references });
    }
  }
  if (manifest.schemaVersion === 2 && (manifest.complete === undefined
    || (manifest.complete && omissions.length) || (!manifest.complete && !omissions.length))) {
    throw new ApiError(400, "INVALID_MANIFEST", "errors.validation");
  }
  return { entries, manifest, omissions, legacy: manifest.schemaVersion === 1 };
}

export function previewPortableImport(zipBuffer: Buffer) {
  const { omissions, legacy } = inspectPortableArchive(zipBuffer);
  return { omissions, legacy, archiveKey: createHash("sha256").update(zipBuffer).digest("hex") };
}

export async function importPortableProjectZip(
  ownerId: string,
  zipBuffer: Buffer,
  options?: { nameOverride?: string; acknowledgedArchiveKey?: string },
) {
  const { entries, manifest, omissions, legacy } = inspectPortableArchive(zipBuffer);
  const legacyCharacters = Map.groupBy(manifest.project.references?.characters ?? [], (row) => row.id ?? randomUUID());
  const charList = manifest.project.characters ?? Array.from(legacyCharacters.values(), (group) => ({
    ...group[0],
    versions: group.flatMap((row, index) => row.versions ?? [{
      id: row.versionId, version: row.version ?? index + 1, profile: row.profile,
      label: row.label, identity: row.identity ?? row.name, appearance: row.appearance,
      imageId: row.imageId, approvedAt: row.approvedAt,
    }]),
  }));
  const legacyLocations = Map.groupBy(manifest.project.references?.locations ?? [], (row) => row.id ?? randomUUID());
  const locList = manifest.project.locations ?? Array.from(legacyLocations.values(), (group) => ({
    ...group[0],
    versions: group.flatMap((row, index) => row.versions ?? [{
      id: row.versionId, version: row.version ?? index + 1, description: row.description ?? row.name,
      details: row.details, imageId: row.imageId, approvedAt: row.approvedAt,
    }]),
  }));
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

  if ((legacy || omissions.length) && options?.acknowledgedArchiveKey !== createHash("sha256").update(zipBuffer).digest("hex")) {
    throw new ApiError(409, "IMPORT_REVIEW_REQUIRED", "errors.validation");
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

      const ids = new Map<string, string>();
      function allocate(oldId: string | null | undefined) {
        if (!oldId) return randomUUID();
        if (ids.has(oldId)) throw new ApiError(400, "INVALID_MANIFEST", "errors.validation");
        const id = randomUUID();
        ids.set(oldId, id);
        return id;
      }
      function mapped(oldId: string | null | undefined) {
        return oldId ? ids.get(oldId) ?? null : null;
      }
      for (const item of preparedMedia) allocate(item.oldId);
      for (const group of [charList, locList, worldList, voiceList]) {
        for (const entity of group) {
          if (entity.id) allocate(entity.id);
          for (const version of entity.versions ?? []) if (version.id) allocate(version.id);
        }
      }
      for (const story of storyList) {
        if (story.id) allocate(story.id);
        for (const scene of story.scenes ?? []) {
          if (scene.id) allocate(scene.id);
          for (const shot of scene.shots ?? []) {
            if (shot.id) allocate(shot.id);
            for (const line of shot.dialogue ?? []) if (line.id) allocate(line.id);
          }
        }
      }
      // Remap structured creative links; omitted media become null or are removed from ID arrays.
      function remap(value: unknown, field = ""): unknown {
        if (Array.isArray(value)) {
          return value.map((item) => remap(item, field.endsWith("Ids") ? field.slice(0, -1) : field))
            .filter((item) => item !== null);
        }
        if (value && typeof value === "object") {
          return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, remap(item, key)]));
        }
        if (typeof value === "string" && field.endsWith("Id")) return mapped(value);
        return value;
      }
      function creative<T>(schema: z.ZodType<T>, value: unknown): T | undefined {
        if (value === undefined) return undefined;
        const parsed = schema.safeParse(remap(value));
        if (!parsed.success) throw new ApiError(400, "INVALID_MANIFEST", "errors.validation");
        return parsed.data;
      }

      // Persist media into active storage backend (strict local OR s3)
      const assetIdMap = new Map<string, string>();
      for (const item of preparedMedia) {
        const [insertedAsset] = await tx
          .insert(storedImages)
          .values({
            id: mapped(item.oldId)!,
            ownerUserId: ownerId,
            universeId,
            assetType: item.meta.type,
            renderSource: item.meta.renderSource ?? "upload",
            originPrompt: item.meta.originPrompt ?? "",
            originProvider: item.meta.originProvider ?? "",
            archivedAt: item.meta.archived ? now : null,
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
            approvedAt: item.meta.approved === true ? now : null,
            createdAt: now,
          })
          .returning({ id: storedImages.id });

        const newAssetId = insertedAsset!.id;
        await commitAssetBuffer(ownerId, universeId, item.meta.type, newAssetId, item.data, item.mime);
        writtenKeys.push(userMediaObjectKey(ownerId, universeId, item.meta.type, newAssetId));
        assetIdMap.set(item.oldId, newAssetId);
      }

      for (const item of preparedMedia) {
        const parentAssetId = mapped(item.meta.parentAssetId);
        if (parentAssetId) await tx.update(storedImages).set({ parentAssetId }).where(eq(storedImages.id, mapped(item.oldId)!));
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
          .values({ id: mapped(vp.id) ?? undefined, universeId, name: vp.name, code: vp.code, createdAt: now, updatedAt: now })
          .returning();
        let activeVerId: string | null = null;
        for (const [idx, ver] of vp.versions.entries()) {
          const [createdVer] = await tx
            .insert(voiceProfileVersions)
            .values({
              id: mapped(ver.id) ?? undefined,
              profileId: createdVp!.id,
              version: ver.version || idx + 1,
              providerVoiceId: ver.providerVoiceId,
              language: ver.language,
              style: ver.style,
              pace: ver.pace,
              pitch: ver.pitch,
              notes: ver.notes,
              sampleAssetId: mapped(ver.sampleAssetId),
              approvedAt: ver.approvedAt ? new Date(ver.approvedAt) : null,
              createdAt: now,
            })
            .returning({ id: voiceProfileVersions.id });
          if (ver.approvedAt && (vp.activeVersionId ? vp.activeVersionId === ver.id : vp.activeVersionId === undefined)) activeVerId = createdVer!.id;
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
          .values({
            id: mapped(ch.id) ?? undefined, universeId, name: ch.name, createdAt: now,
            persona: creative(characterPersonaSchema.partial(), ch.persona),
            graphX: ch.graphX, graphY: ch.graphY, voiceProfileId: mapped(ch.voiceProfileId),
          })
          .returning();
        const versions: z.infer<typeof importedCharacterVersionSchema>[] = ch.versions?.length
          ? ch.versions
          : [{ version: 1, identity: ch.identity ?? ch.name, appearance: ch.appearance ?? "", imageId: ch.imageId ?? null }];
        let lastVerId: string | null = null;
        for (const [idx, ver] of versions.entries()) {
          const [createdVer] = await tx
            .insert(characterVersions)
            .values({
              id: mapped(ver.id) ?? undefined,
              characterId: createdChar!.id,
              version: ver.version || idx + 1,
              profile: creative(characterProfile, ver.profile),
              label: ver.label ?? "",
              identity: ver.identity,
              appearance: ver.appearance ?? "",
              imageId: ver.imageId ? (assetIdMap.get(ver.imageId) ?? null) : null,
              approvedAt: ver.approvedAt ? new Date(ver.approvedAt) : null,
              createdAt: now,
            })
            .returning({ id: characterVersions.id });
          if (ver.approvedAt && (ch.activeVersionId ? ch.activeVersionId === ver.id : ch.activeVersionId === undefined)) lastVerId = createdVer!.id;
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
          .values({ id: mapped(loc.id) ?? undefined, universeId, name: loc.name, createdAt: now,
            placeProfile: creative(placeProfileSchema.partial(), loc.placeProfile), mapX: loc.mapX, mapY: loc.mapY })
          .returning();
        const versions: z.infer<typeof importedLocationVersionSchema>[] = loc.versions?.length
          ? loc.versions
          : [{ version: 1, description: loc.description ?? loc.name, imageId: loc.imageId ?? null }];
        for (const [idx, ver] of versions.entries()) {
          const [createdVer] = await tx
            .insert(locationVersions)
            .values({
              id: mapped(ver.id) ?? undefined,
              locationId: createdLoc!.id,
              version: ver.version || idx + 1,
              details: creative(locationDetails, ver.details),
              description: ver.description,
              imageId: ver.imageId ? (assetIdMap.get(ver.imageId) ?? null) : null,
              approvedAt: ver.approvedAt ? new Date(ver.approvedAt) : null,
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
          .values({ id: mapped(rec.id) ?? undefined, universeId, kind: rec.kind,
            activeVersion: rec.activeVersion !== undefined ? rec.activeVersion : Math.max(0, ...rec.versions.filter((version) => version.approvedAt).map((version) => version.version)) || null,
            profile: creative(worldProfileSchema.partial(), rec.profile),
            archivedAt: rec.archivedAt ? new Date(rec.archivedAt) : null, createdAt: now })
          .returning();
        for (const [idx, ver] of rec.versions.entries()) {
          await tx.insert(worldRecordVersions).values({
            id: mapped(ver.id) ?? undefined,
            recordId: createdRec!.id,
            version: ver.version || idx + 1,
            details: creative(recordDetails, ver.details),
            title: ver.title,
            description: ver.description,
            referenceId: ver.referenceId ? (assetIdMap.get(ver.referenceId) ?? null) : null,
            approvedAt: ver.approvedAt ? new Date(ver.approvedAt) : null,
            createdAt: now,
          });
        }
      }

      // Stories, scenes, shots, dialogue
      for (const st of storyList) {
        const [createdStory] = await tx
          .insert(stories)
          .values({
            id: mapped(st.id) ?? undefined,
            universeId,
            title: st.title,
            season: st.season ?? null,
            episode: st.episode ?? null,
            synopsis: st.synopsis ?? "",
            narrative: st.narrative ?? "",
            style: st.style ?? "",
            language: st.language,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        const shotIdMap = new Map<string, string>();
        const groups = new Map<string, string>();
        for (const [sceneIdx, sc] of (st.scenes ?? []).entries()) {
          const [createdScene] = await tx
            .insert(scenes)
            .values({
              id: mapped(sc.id) ?? undefined,
              storyId: createdStory!.id,
              before: sc.before, after: sc.after,
              continuitySnapshot: sc.continuitySnapshot ? { ...sc.continuitySnapshot, inheritedFromSceneId: mapped(sc.continuitySnapshot.inheritedFromSceneId) } : undefined,
              position: sceneIdx + 1,
              title: sc.title,
              summary: sc.summary ?? "",
              transition: sc.transition ?? "",
              locationVersionId: sc.locationVersionId ? (locVersionMap.get(sc.locationVersionId) ?? null) : null,
              createdAt: now,
            })
            .returning();
          for (const [shotIdx, sh] of (sc.shots ?? []).entries()) {
            const raw = sh.production;
            const remappedProd: ShotProduction = raw ? {
              ...raw,
              pictureId: mapped(raw.pictureId), videoId: mapped(raw.videoId),
              takeIds: raw.takeIds?.flatMap((id) => mapped(id) ?? []),
              castVersionIds: raw.castVersionIds?.flatMap((id) => mapped(id) ?? []),
              props: raw.props?.flatMap((prop) => {
                const versionId = mapped(prop.versionId);
                return versionId ? [{ ...prop, versionId, ownerId: mapped(prop.ownerId) }] : [];
              }),
              status: raw.status === "approved" && !mapped(raw.pictureId) && !mapped(raw.videoId) ? "draft" : raw.status,
            } : {};
            const [createdShot] = await tx
              .insert(shots)
              .values({
                id: mapped(sh.id) ?? undefined,
                sceneId: createdScene!.id,
                tailFrameAssetId: mapped(sh.tailFrameAssetId),
                continuityMeta: sh.continuityMeta ? {
                  ...sh.continuityMeta, bridgeSourceSceneId: mapped(sh.continuityMeta.bridgeSourceSceneId),
                  relayFromShotId: mapped(sh.continuityMeta.relayFromShotId), endFrameAssetId: mapped(sh.continuityMeta.endFrameAssetId),
                } : undefined,
                position: shotIdx + 1,
                title: sh.title,
                action: sh.action,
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
              const safeEnd = Math.min(dlg.endMs, sh.durationMs);
              if (safeEnd <= dlg.startMs) continue;
              await tx.insert(dialogueLines).values({
                id: mapped(dlg.id) ?? undefined,
                storyId: createdStory!.id,
                shotId: createdShot!.id,
                voiceProfileVersionId: mapped(dlg.voiceProfileVersionId),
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
              if (clip.groupId && !groups.has(clip.groupId)) groups.set(clip.groupId, randomUUID());
              return [{
                ...clip,
                groupId: clip.groupId ? groups.get(clip.groupId)! : null,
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

      for (const row of manifest.project.relationships ?? []) {
        const { sourceCharacterId, targetCharacterId, label, reverseLabel, category, direction, status, strength, description, storyLinks } = row;
        const values = creative(relationshipInput, { sourceCharacterId, targetCharacterId, label, reverseLabel, category, direction, status, strength, description, storyLinks });
        if (values) await tx.insert(characterRelationships).values({ ...values, universeId });
      }
      for (const row of manifest.project.connections ?? []) {
        const { sourceLocationId, targetLocationId, label, reverseLabel, category, direction, status, travelTime, description, storyLinks } = row;
        const values = creative(locationConnectionInput, { sourceLocationId, targetLocationId, label, reverseLabel, category, direction, status, travelTime, description, storyLinks });
        if (values) await tx.insert(locationConnections).values({ ...values, universeId });
      }
      for (const slot of manifest.project.slots ?? []) {
        const versionId = mapped(slot.versionId);
        const assetId = mapped(slot.assetId);
        if (versionId && assetId) await tx.insert(characterReferenceSlots).values({ versionId, assetId, slot: slot.slot, notes: slot.notes });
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
