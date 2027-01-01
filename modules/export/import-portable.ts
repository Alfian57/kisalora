import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  characters,
  characterVersions,
  characterRelationships,
  characterReferenceSlots,
  dialogueLines,
  locations,
  locationVersions,
  locationConnections,
  projectTemplates,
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
import { probeMedia } from "@/modules/asset/receive-media";
import { userMediaObjectKey } from "@/modules/asset/storage-adapter";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import { detectVerdantContentSignature } from "@/modules/template-library/origin-guard";
import { enforceAccountCapacity, enforceCount, readEffectivePlan } from "@/modules/plans/entitlements";
import type { TemplateOrigin } from "@/modules/universe/template-contracts";
import { characterProfile, locationDetails, type ShotProduction } from "@/modules/story/production";
import { compositionSchema } from "@/modules/timeline/composition";
import { normalizeCreativeConfig, universeCreativeConfigSchema } from "@/modules/universe/creative-config";
import { readZipArchive } from "./zip-reader";
import { portableAssetReferences } from "./portable-coverage";
import {
  importedAssetMetaSchema,
  importedCharacterVersionSchema,
  importedLocationVersionSchema,
  portableManifestSchema,
  recordDetails,
} from "./portable-manifest";
import { characterPersonaSchema } from "@/modules/story/persona";
import { relationshipInput } from "@/modules/story/relationship-contracts";
import { locationConnectionInput, placeProfileSchema } from "@/modules/world/place-contracts";
import { worldProfileSchema } from "@/modules/world/world-profile";

export { portableManifestSchema } from "./portable-manifest";

const MAX_MEDIA_DURATION_MS = 3_600_000; // 60 min ceiling

async function probeMediaBuffer(
  type: "audio" | "video",
  data: Buffer,
): Promise<{ mime: string; width: number | null; height: number | null; durationMs: number }> {
  const scratchBase = getScratchDir();
  await mkdir(scratchBase, { recursive: true, mode: 0o750 });
  const tempDir = await mkdtemp(join(scratchBase, "kisalora-import-probe-"));
  const tempFile = join(tempDir, "media.bin");
  try {
    await writeFile(tempFile, data, { mode: 0o600 });
    const probed = await probeMedia(tempFile, type);
    return {
      mime: probed.mime,
      width: probed.width,
      height: probed.height,
      durationMs: Math.min(MAX_MEDIA_DURATION_MS, probed.durationMs),
    };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "INVALID_MEDIA", "errors.validation");
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

function inspectPortableArchive(zipBuffer: Buffer) {
  if (!zipBuffer.length) {
    throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  }
  if (zipBuffer.length > getImportPortableMaxBytes()) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
  }

  let entries: ReturnType<typeof readZipArchive>;
  try {
    const maxBytes = getImportPortableMaxBytes();
    entries = readZipArchive(zipBuffer, {
      maxTotalUncompressedBytes: maxBytes,
      maxEntryBytes: maxBytes,
      maxEntries: 250,
    });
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
  if ((manifest.complete && omissions.length) || (!manifest.complete && !omissions.length)) {
    throw new ApiError(400, "INVALID_MANIFEST", "errors.validation");
  }
  return { entries, manifest, omissions };
}

export function previewPortableImport(zipBuffer: Buffer) {
  const { omissions } = inspectPortableArchive(zipBuffer);
  return { omissions, archiveKey: createHash("sha256").update(zipBuffer).digest("hex") };
}

export async function importPortableProjectZip(
  ownerId: string,
  zipBuffer: Buffer,
  options?: { nameOverride?: string; acknowledgedArchiveKey?: string },
) {
  const { entries, manifest, omissions } = inspectPortableArchive(zipBuffer);
  const charList = manifest.project.characters ?? [];
  const locList = manifest.project.locations ?? [];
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
      const probed = await probeMediaBuffer(assetMeta.type, fileEntry.data);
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

  if (omissions.length && options?.acknowledgedArchiveKey !== createHash("sha256").update(zipBuffer).digest("hex")) {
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

      let importedOrigin: TemplateOrigin = manifest.project.universe.sourceTemplateOrigin ?? "original";
      let importedSourceTemplateId: string | null = null;
      if (manifest.project.universe.sourceTemplateId) {
        const [referencedTemplate] = await tx
          .select({
            id: projectTemplates.id,
            scope: projectTemplates.scope,
            ownerUserId: projectTemplates.ownerUserId,
            sourceTemplateOrigin: projectTemplates.sourceTemplateOrigin,
          })
          .from(projectTemplates)
          .where(eq(projectTemplates.id, manifest.project.universe.sourceTemplateId))
          .limit(1);
        if (referencedTemplate) {
          importedSourceTemplateId = referencedTemplate.id;
          if (importedOrigin === "original") {
            if (referencedTemplate.scope === "global") {
              importedOrigin = "global_template";
            } else if (referencedTemplate.ownerUserId !== ownerId) {
              importedOrigin = "community_template";
            } else if (referencedTemplate.sourceTemplateOrigin !== "original") {
              importedOrigin = referencedTemplate.sourceTemplateOrigin;
            }
          }
        }
      }
      if (
        importedOrigin === "original"
        && detectVerdantContentSignature({
          characterNames: charList.map((c) => c.name),
          locationNames: locList.map((l) => l.name),
          storyTitles: storyList.map((s) => s.title),
          assetTags: manifest.assets.map((a) => a.tags ?? []),
        })
      ) {
        importedOrigin = "verdant";
      }

      const [createdUniverse] = await tx
        .insert(universes)
        .values({
          ownerUserId: ownerId,
          name: (options?.nameOverride?.trim() || manifest.project.universe.name).slice(0, 120),
          description: manifest.project.universe.description,
          genre: manifest.project.universe.genre,
          projectLanguage: manifest.project.universe.projectLanguage,
          sourceTemplateOrigin: importedOrigin,
          sourceTemplateId: importedSourceTemplateId,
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
      function allocate(kind: string, oldId: string | null | undefined) {
        if (!oldId) return randomUUID();
        const key = `${kind}:${oldId}`;
        if (ids.has(key)) throw new ApiError(400, "INVALID_MANIFEST", "errors.validation");
        const id = randomUUID();
        ids.set(key, id);
        return id;
      }
      function mapped(kind: string, oldId: string | null | undefined) {
        return oldId ? ids.get(`${kind}:${oldId}`) ?? null : null;
      }
      const assetIdMap = new Map<string, string>();
      const charIdMap = new Map<string, string>();
      const charVerMap = new Map<string, string>();
      const locIdMap = new Map<string, string>();
      const locVerMap = new Map<string, string>();
      const worldIdMap = new Map<string, string>();
      const worldVerMap = new Map<string, string>();
      const voiceIdMap = new Map<string, string>();
      const voiceVerMap = new Map<string, string>();
      const storyIdMap = new Map<string, string>();
      const sceneIdMap = new Map<string, string>();
      const shotIdMap = new Map<string, string>();

      for (const item of preparedMedia) {
        assetIdMap.set(item.oldId, allocate("asset", item.oldId));
      }
      for (const entity of charList) {
        if (entity.id) charIdMap.set(entity.id, allocate("char", entity.id));
        for (const version of entity.versions ?? []) if (version.id) charVerMap.set(version.id, allocate("charVer", version.id));
      }
      for (const entity of locList) {
        if (entity.id) locIdMap.set(entity.id, allocate("loc", entity.id));
        for (const version of entity.versions ?? []) if (version.id) locVerMap.set(version.id, allocate("locVer", version.id));
      }
      for (const entity of worldList) {
        if (entity.id) worldIdMap.set(entity.id, allocate("world", entity.id));
        for (const version of entity.versions ?? []) if (version.id) worldVerMap.set(version.id, allocate("worldVer", version.id));
      }
      for (const entity of voiceList) {
        if (entity.id) voiceIdMap.set(entity.id, allocate("voice", entity.id));
        for (const version of entity.versions ?? []) if (version.id) voiceVerMap.set(version.id, allocate("voiceVer", version.id));
      }
      for (const story of storyList) {
        if (story.id) storyIdMap.set(story.id, allocate("story", story.id));
        for (const scene of story.scenes ?? []) {
          if (scene.id) sceneIdMap.set(scene.id, allocate("scene", scene.id));
          for (const shot of scene.shots ?? []) {
            if (shot.id) shotIdMap.set(shot.id, allocate("shot", shot.id));
            for (const line of shot.dialogue ?? []) if (line.id) allocate("dialogue", line.id);
          }
        }
      }
      const fieldKind = (field: string): Map<string, string> => {
        if (field === "sourceCharacterId" || field === "targetCharacterId" || field === "ownerId" || field === "characterId" || field === "linkedCharacterId") return charIdMap;
        if (field === "characterVersionId" || field === "castVersionId" || field === "versionId") return charVerMap;
        if (field === "sourceLocationId" || field === "targetLocationId" || field === "parentLocationId" || field === "locationId" || field === "linkedLocationId") return locIdMap;
        if (field === "locationVersionId") return locVerMap;
        if (field === "regionId" || field === "relatedRecordId" || field === "recordId") return worldIdMap;
        if (field === "voiceProfileId") return voiceIdMap;
        if (field === "voiceProfileVersionId") return voiceVerMap;
        if (field === "storyId" || field === "linkedStoryId") return storyIdMap;
        if (field === "sceneId" || field === "inheritedFromSceneId" || field === "bridgeSourceSceneId") return sceneIdMap;
        if (field === "shotId" || field === "relayFromShotId") return shotIdMap;
        return assetIdMap;
      };
      // Remap structured creative links; omitted media become null or are removed from ID arrays.
      function remap(value: unknown, field = ""): unknown {
        if (Array.isArray(value)) {
          return value.map((item) => remap(item, field.endsWith("Ids") ? field.slice(0, -1) : field))
            .filter((item) => item !== null);
        }
        if (value && typeof value === "object") {
          return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, remap(item, key)]));
        }
        if (typeof value === "string" && field.endsWith("Id")) return fieldKind(field).get(value) ?? null;
        return value;
      }
      function creative<T>(schema: z.ZodType<T>, value: unknown): T | undefined {
        if (value === undefined) return undefined;
        const parsed = schema.safeParse(remap(value));
        if (!parsed.success) throw new ApiError(400, "INVALID_MANIFEST", "errors.validation");
        return parsed.data;
      }

      // Persist media into active storage backend (strict local OR s3)
      for (const item of preparedMedia) {
        const [insertedAsset] = await tx
          .insert(storedImages)
          .values({
            id: assetIdMap.get(item.oldId)!,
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
        const parentAssetId = mapped("asset", item.meta.parentAssetId);
        const itemId = mapped("asset", item.oldId)!;
        if (parentAssetId) await tx.update(storedImages).set({ parentAssetId }).where(eq(storedImages.id, itemId));
      }

      if (manifest.project.universe.coverAssetId || createdUniverse?.creativeConfig?.masterStyleAssetId) {
        const mappedCover = manifest.project.universe.coverAssetId
          ? assetIdMap.get(manifest.project.universe.coverAssetId)
          : undefined;
        const rawCreative = manifest.project.universe.creativeConfig;
        const parsedCreative = rawCreative ? universeCreativeConfigSchema.safeParse(rawCreative) : null;
        const patch: Partial<typeof universes.$inferInsert> = {};
        if (mappedCover) patch.coverAssetId = mappedCover;
        if (parsedCreative?.success && parsedCreative.data.masterStyleAssetId) {
          patch.creativeConfig = normalizeCreativeConfig({
            ...parsedCreative.data,
            masterStyleAssetId: assetIdMap.get(parsedCreative.data.masterStyleAssetId) ?? null,
          });
        }
        if (Object.keys(patch).length > 0) {
          await tx.update(universes).set(patch).where(eq(universes.id, universeId));
        }
      }

      // Voice profiles
      for (const vp of voiceList) {
        const [createdVp] = await tx
          .insert(voiceProfiles)
          .values({ id: mapped("voice", vp.id) ?? undefined, universeId, name: vp.name, code: vp.code, createdAt: now, updatedAt: now })
          .returning();
        let activeVerId: string | null = null;
        for (const [idx, ver] of vp.versions.entries()) {
          const [createdVer] = await tx
            .insert(voiceProfileVersions)
            .values({
              id: mapped("voiceVer", ver.id) ?? undefined,
              profileId: createdVp!.id,
              version: ver.version || idx + 1,
              providerVoiceId: ver.providerVoiceId,
              language: ver.language,
              style: ver.style,
              pace: ver.pace,
              pitch: ver.pitch,
              notes: ver.notes,
              sampleAssetId: mapped("asset", ver.sampleAssetId),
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
            id: mapped("char", ch.id) ?? undefined, universeId, name: ch.name, createdAt: now,
            persona: creative(characterPersonaSchema.partial(), ch.persona),
            graphX: ch.graphX, graphY: ch.graphY, voiceProfileId: mapped("voice", ch.voiceProfileId),
          })
          .returning();
        const versions: z.infer<typeof importedCharacterVersionSchema>[] = ch.versions?.length
          ? ch.versions
          : [{ version: 1, identity: ch.name, appearance: "", imageId: null }];
        let lastVerId: string | null = null;
        for (const [idx, ver] of versions.entries()) {
          const [createdVer] = await tx
            .insert(characterVersions)
            .values({
              id: mapped("charVer", ver.id) ?? undefined,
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
          .values({ id: mapped("loc", loc.id) ?? undefined, universeId, name: loc.name, createdAt: now,
            placeProfile: creative(placeProfileSchema.partial(), loc.placeProfile), mapX: loc.mapX, mapY: loc.mapY })
          .returning();
        const versions: z.infer<typeof importedLocationVersionSchema>[] = loc.versions?.length
          ? loc.versions
          : [{ version: 1, description: loc.name, imageId: null }];
        for (const [idx, ver] of versions.entries()) {
          const [createdVer] = await tx
            .insert(locationVersions)
            .values({
              id: mapped("locVer", ver.id) ?? undefined,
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
          .values({ id: mapped("world", rec.id) ?? undefined, universeId, kind: rec.kind,
            activeVersion: rec.activeVersion !== undefined ? rec.activeVersion : Math.max(0, ...rec.versions.filter((version) => version.approvedAt).map((version) => version.version)) || null,
            profile: creative(worldProfileSchema.partial(), rec.profile),
            archivedAt: rec.archivedAt ? new Date(rec.archivedAt) : null, createdAt: now })
          .returning();
        for (const [idx, ver] of rec.versions.entries()) {
          await tx.insert(worldRecordVersions).values({
            id: mapped("worldVer", ver.id) ?? undefined,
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
            id: mapped("story", st.id) ?? undefined,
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
        const groups = new Map<string, string>();
        for (const [sceneIdx, sc] of (st.scenes ?? []).entries()) {
          const [createdScene] = await tx
            .insert(scenes)
            .values({
              id: mapped("scene", sc.id) ?? undefined,
              storyId: createdStory!.id,
              before: sc.before, after: sc.after,
              continuitySnapshot: sc.continuitySnapshot ? { ...sc.continuitySnapshot, inheritedFromSceneId: mapped("scene", sc.continuitySnapshot.inheritedFromSceneId) } : undefined,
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
            const picId = raw ? mapped("asset", raw.pictureId) : null;
            const vidId = raw ? mapped("asset", raw.videoId) : null;
            const remappedProd: ShotProduction = raw ? {
              ...raw,
              pictureId: picId,
              videoId: vidId,
              previewPictureId: mapped("asset", raw.previewPictureId),
              previewVideoId: mapped("asset", raw.previewVideoId),
              takeIds: raw.takeIds?.flatMap((id) => mapped("asset", id) ?? []),
              videoReferenceIds: raw.videoReferenceIds?.flatMap((id) => mapped("asset", id) ?? []),
              castVersionIds: raw.castVersionIds?.flatMap((id) => mapped("charVer", id) ?? []),
              props: raw.props?.flatMap((prop) => {
                const versionId = mapped("worldVer", prop.versionId);
                return versionId ? [{ ...prop, versionId, ownerId: mapped("char", prop.ownerId) }] : [];
              }),
              spatialBlocking: raw.spatialBlocking ? {
                ...raw.spatialBlocking,
                actors: raw.spatialBlocking.actors.map((actor) => ({
                  ...actor,
                  characterVersionId: mapped("charVer", actor.characterVersionId),
                })),
              } : undefined,
              multiAnglePlan: raw.multiAnglePlan?.map((seg) => ({
                ...seg,
                endAnchorAssetId: mapped("asset", seg.endAnchorAssetId),
                startAnchorAssetId: mapped("asset", seg.startAnchorAssetId),
              })),
              keyframeQaSummary: raw.keyframeQaSummary && mapped("asset", raw.keyframeQaSummary.assetId) ? {
                ...raw.keyframeQaSummary,
                assetId: mapped("asset", raw.keyframeQaSummary.assetId)!,
              } : undefined,
              status: raw.status === "approved" && !picId && !vidId ? "draft" : raw.status,
            } : {};
            const [createdShot] = await tx
              .insert(shots)
              .values({
                id: mapped("shot", sh.id) ?? undefined,
                sceneId: createdScene!.id,
                tailFrameAssetId: mapped("asset", sh.tailFrameAssetId),
                continuityMeta: sh.continuityMeta ? {
                  ...sh.continuityMeta,
                  bridgeSourceSceneId: mapped("scene", sh.continuityMeta.bridgeSourceSceneId),
                  relayFromShotId: mapped("shot", sh.continuityMeta.relayFromShotId),
                  endFrameAssetId: mapped("asset", sh.continuityMeta.endFrameAssetId),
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
            for (const dlg of sh.dialogue ?? []) {
              const safeEnd = Math.min(dlg.endMs, sh.durationMs);
              if (safeEnd <= dlg.startMs) continue;
              await tx.insert(dialogueLines).values({
                id: mapped("dialogue", dlg.id) ?? undefined,
                storyId: createdStory!.id,
                shotId: createdShot!.id,
                voiceProfileVersionId: mapped("voiceVer", dlg.voiceProfileVersionId),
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
        const versionId = mapped("charVer", slot.versionId);
        const assetId = mapped("asset", slot.assetId);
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
