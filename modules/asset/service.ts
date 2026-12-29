import "server-only";
import { rm } from "node:fs/promises";
import { and, count, desc, eq, ilike, inArray, isNotNull, isNull, lt, notExists, or, sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import {
  assetDependencies,
  characterReferenceSlots,
  characters,
  characterVersions,
  generationJobs,
  generationQuotes,
  referenceSlots,
  renderJobs,
  storedImages,
  stories,
  storyTimelines,
  timelineCheckpoints,
  universes,
} from "@/db/schema";
import type { AssetMetadata, AssetQuery, BulkAssetCommand } from "./library";
import { ApiError } from "@/lib/http";
import { shouldUseLocalAccelRedirect } from "@/lib/config";
import { editUniverseContent, getUniverse, requireUniverseOwner, universeAccessCondition } from "@/modules/universe/service";
import { recordCharacterSnapshot } from "@/modules/history/snapshots";
import { ensureAssetBaseline, recordAssetSnapshot } from "@/modules/history/graph-asset-history";
import { imageReservationSize, receiveImage } from "./receive-image";
import {
  assetFiles, commitStagedAsset, deleteAssetObject, imageFiles, internalAssetKey, openDevelopmentAsset,
} from "./storage";
import { reserveImageBytes } from "./capacity";
import { enforceAccountCapacity } from "@/modules/plans/entitlements";
import { mediaReservationSize, receiveMedia } from "./receive-media";
import { purgeArchivedAssetInternal, purgeArchivedAssetTx } from "./purge";

export { purgeArchivedAssetInternal };

const safeFields = {
  id: storedImages.id,
  generationJobId: storedImages.generationJobId,
  assetType: storedImages.assetType,
  renderSource: storedImages.renderSource,
  originalName: storedImages.originalName,
  title: storedImages.title,
  tags: storedImages.tags,
  folder: storedImages.folder, parentAssetId: storedImages.parentAssetId,
  originPrompt: storedImages.originPrompt,
  originProvider: storedImages.originProvider,
  archivedAt: storedImages.archivedAt,
  mime: storedImages.mime,
  bytes: storedImages.bytes,
  width: storedImages.width,
  height: storedImages.height,
  durationMs: storedImages.durationMs,
  sha256: storedImages.sha256,
  approvedAt: storedImages.approvedAt,
  createdAt: storedImages.createdAt,
};

export async function listImages(ownerId: string, universeId: string) {
  const project = await getUniverse(ownerId, universeId);
  return getDatabase().select(safeFields).from(storedImages)
    .where(and(eq(storedImages.ownerUserId, project.ownerUserId), eq(storedImages.universeId, universeId),
      eq(storedImages.assetType, "image"), isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt),
      sql`NOT (${storedImages.tags} @> '["inpaint-mask"]'::jsonb)`))
    .orderBy(desc(storedImages.createdAt), desc(storedImages.id)).limit(100);
}

export async function listAssets(ownerId: string, universeId: string) {
  const project = await getUniverse(ownerId, universeId);
  return getDatabase().select(safeFields).from(storedImages)
    .where(and(eq(storedImages.ownerUserId, project.ownerUserId), eq(storedImages.universeId, universeId), isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt),
      sql`NOT (${storedImages.tags} @> '["inpaint-mask"]'::jsonb)`))
    .orderBy(desc(storedImages.createdAt), desc(storedImages.id)).limit(100);
}

export async function mediaIndex(actorId: string, universeId: string) {
  const project = await getUniverse(actorId, universeId);
  return getDatabase().select({
    id: storedImages.id, title: storedImages.title, originalName: storedImages.originalName,
    assetType: storedImages.assetType, approvedAt: storedImages.approvedAt, folder: storedImages.folder,
    parentAssetId: storedImages.parentAssetId, durationMs: storedImages.durationMs, renderSource: storedImages.renderSource,
    mime: storedImages.mime, bytes: storedImages.bytes,
    createdAt: storedImages.createdAt, archivedAt: storedImages.archivedAt,
  }).from(storedImages).where(and(eq(storedImages.ownerUserId, project.ownerUserId),
    eq(storedImages.universeId, universeId), isNotNull(storedImages.readyAt)))
    .orderBy(desc(storedImages.createdAt), desc(storedImages.id));
}

export async function assetDetails(actorId: string, universeId: string, id: string) {
  const [row] = await getDatabase().select(safeFields).from(storedImages)
    .innerJoin(universes, eq(universes.id, storedImages.universeId))
    .where(and(eq(storedImages.id, id), eq(universes.id, universeId), universeAccessCondition(actorId),
      isNull(universes.deletedAt), isNotNull(storedImages.readyAt)));
  return row;
}

export async function getAssetProvenance(actorId: string, universeId: string, assetId: string) {
  const asset = await assetDetails(actorId, universeId, assetId);
  if (!asset) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const db = getDatabase();
  const [upstream, downstream] = await Promise.all([
    db
      .select({
        id: assetDependencies.id,
        relation: assetDependencies.relation,
        assetId: storedImages.id,
        title: storedImages.title,
        assetType: storedImages.assetType,
        createdAt: assetDependencies.createdAt,
      })
      .from(assetDependencies)
      .innerJoin(storedImages, eq(storedImages.id, assetDependencies.sourceAssetId))
      .where(and(eq(assetDependencies.universeId, universeId), eq(assetDependencies.targetAssetId, assetId))),
    db
      .select({
        id: assetDependencies.id,
        relation: assetDependencies.relation,
        assetId: storedImages.id,
        title: storedImages.title,
        assetType: storedImages.assetType,
        createdAt: assetDependencies.createdAt,
      })
      .from(assetDependencies)
      .innerJoin(storedImages, eq(storedImages.id, assetDependencies.targetAssetId))
      .where(and(eq(assetDependencies.universeId, universeId), eq(assetDependencies.sourceAssetId, assetId))),
  ]);
  return { assetId, upstream, downstream };
}

export async function exportMediaMetadata(actorId: string, universeId: string) {
  const universe = await getUniverse(actorId, universeId);
  return getDatabase().select(safeFields).from(storedImages).where(and(
    eq(storedImages.ownerUserId, universe.ownerUserId), eq(storedImages.universeId, universeId), isNotNull(storedImages.readyAt),
  )).orderBy(storedImages.createdAt, storedImages.id);
}

export async function browseAssets(ownerId: string, universeId: string, query: AssetQuery) {
  const project = await getUniverse(ownerId, universeId);
  const pattern = `%${query.q.replace(/[\\%_]/g, "\\$&")}%`;
  const baseWhere = and(
    eq(storedImages.ownerUserId, project.ownerUserId), eq(storedImages.universeId, universeId), isNotNull(storedImages.readyAt),
    query.archived ? isNotNull(storedImages.archivedAt) : isNull(storedImages.archivedAt),
    query.folder !== undefined ? eq(storedImages.folder, query.folder) : undefined,
    query.type ? eq(storedImages.assetType, query.type) : undefined,
    query.audioCategory ? eq(storedImages.audioCategory, query.audioCategory) : undefined,
    query.source ? eq(storedImages.renderSource, query.source) : undefined,
    query.approved === "yes" ? isNotNull(storedImages.approvedAt) : query.approved === "no" ? isNull(storedImages.approvedAt) : undefined,
    query.tag
      ? sql`${storedImages.tags} @> ${JSON.stringify([query.tag])}::jsonb`
      : sql`NOT (${storedImages.tags} @> '["inpaint-mask"]'::jsonb)`,
    query.q ? or(ilike(storedImages.title, pattern), ilike(storedImages.originalName, pattern), ilike(storedImages.originProvider, pattern)) : undefined,
  );
  const db = getDatabase();
  const [{ total }] = await db.select({ total: count() }).from(storedImages).where(baseWhere);
  const totalPages = Math.max(1, Math.ceil(total / query.limit));

  if (query.cursor && !query.page) {
    const rows = await db.select(safeFields).from(storedImages).where(and(
      baseWhere,
      sql`(${storedImages.createdAt}, ${storedImages.id}) < (
        SELECT created_at, id FROM stored_images WHERE id = ${query.cursor} AND owner_user_id = ${project.ownerUserId} AND universe_id = ${universeId}
      )`,
    )).orderBy(desc(storedImages.createdAt), desc(storedImages.id)).limit(query.limit + 1);
    const items = rows.slice(0, query.limit);
    return {
      items,
      nextCursor: rows.length > query.limit ? items.at(-1)?.id ?? null : null,
      total,
      page: 1,
      totalPages,
      limit: query.limit,
    };
  }

  const currentPage = Math.min(Math.max(1, query.page ?? 1), totalPages);
  const offset = (currentPage - 1) * query.limit;
  const items = await db.select(safeFields).from(storedImages)
    .where(baseWhere)
    .orderBy(desc(storedImages.createdAt), desc(storedImages.id))
    .limit(query.limit)
    .offset(offset);
  return {
    items,
    nextCursor: currentPage < totalPages ? items.at(-1)?.id ?? null : null,
    total,
    page: currentPage,
    totalPages,
    limit: query.limit,
  };
}

export async function organizeAsset(ownerId: string, assetId: string, metadata: AssetMetadata) {
  const file = await getAsset(ownerId, assetId);
  const { archived, ...fields } = metadata;
  return editUniverseContent(ownerId, file.universeId, async (tx) => {
    if (archived) {
      const reference = JSON.stringify([{ assetId: file.id }]);
      const [used] = await tx.select({ id: stories.id }).from(stories).where(and(
        eq(stories.universeId, file.universeId), isNull(stories.deletedAt),
        sql`(exists (select 1 from ${storyTimelines} where ${storyTimelines.storyId} = ${stories.id}
          and ${storyTimelines.composition}->'clips' @> ${reference}::jsonb)
          or exists (select 1 from ${timelineCheckpoints} where ${timelineCheckpoints.storyId} = ${stories.id}
          and ${timelineCheckpoints.composition}->'clips' @> ${reference}::jsonb))`,
      )).limit(1);
      if (used) throw new ApiError(409, "ASSET_IN_TIMELINE", "production.assetInTimeline");
    }
    if (fields.parentAssetId) {
      const [parent] = await tx.select({ id: storedImages.id }).from(storedImages).where(and(
        eq(storedImages.id, fields.parentAssetId), eq(storedImages.universeId, file.universeId),
        eq(storedImages.ownerUserId, file.storageOwnerId), eq(storedImages.assetType, file.assetType),
        isNotNull(storedImages.readyAt), lt(storedImages.createdAt, file.createdAt),
      ));
      if (!parent) throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
    }
    await ensureAssetBaseline(tx, assetId, ownerId);
    const [saved] = await tx.update(storedImages).set({
      ...fields,
      ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }),
    }).where(and(eq(storedImages.id, assetId), eq(storedImages.ownerUserId, file.storageOwnerId))).returning(safeFields);
    if (!saved) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    const changeType = archived === true
      ? "archived"
      : archived === false
        ? "restored_archive"
        : "edited";
    await recordAssetSnapshot(tx, {
      assetId,
      actorUserId: ownerId,
      changeType,
      summary: saved.title || saved.originalName || "",
    });
    return saved;
  });
}

export async function bulkOrganizeAssets(actorId: string, universeId: string, command: BulkAssetCommand) {
  const objectsToDelete: Array<{ ownerUserId: string; universeId: string; assetType: "image" | "audio" | "video"; id: string }> = [];
  const result = await editUniverseContent(actorId, universeId, async (tx, _limits, projectOwnerId) => {
    const rows = await tx.select(safeFields).from(storedImages).where(and(
      eq(storedImages.universeId, universeId),
      eq(storedImages.ownerUserId, projectOwnerId),
      isNotNull(storedImages.readyAt),
      inArray(storedImages.id, command.ids),
    ));
    if (!rows.length) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const blockedIds: string[] = [];
    const updatedIds: string[] = [];
    let skipped = 0;

    for (const row of rows) {
      if (command.action === "archive") {
        if (row.archivedAt) {
          skipped += 1;
          continue;
        }
        const reference = JSON.stringify([{ assetId: row.id }]);
        const [used] = await tx.select({ id: stories.id }).from(stories).where(and(
          eq(stories.universeId, universeId), isNull(stories.deletedAt),
          sql`(exists (select 1 from ${storyTimelines} where ${storyTimelines.storyId} = ${stories.id}
            and ${storyTimelines.composition}->'clips' @> ${reference}::jsonb)
            or exists (select 1 from ${timelineCheckpoints} where ${timelineCheckpoints.storyId} = ${stories.id}
            and ${timelineCheckpoints.composition}->'clips' @> ${reference}::jsonb))`,
        )).limit(1);
        if (used) {
          blockedIds.push(row.id);
          continue;
        }
        await ensureAssetBaseline(tx, row.id, actorId);
        await tx.update(storedImages).set({ archivedAt: new Date() }).where(eq(storedImages.id, row.id));
        await recordAssetSnapshot(tx, {
          assetId: row.id,
          actorUserId: actorId,
          changeType: "archived",
          summary: row.title || row.originalName || "",
        });
        updatedIds.push(row.id);
      } else if (command.action === "restore") {
        if (!row.archivedAt) {
          skipped += 1;
          continue;
        }
        await ensureAssetBaseline(tx, row.id, actorId);
        await tx.update(storedImages).set({ archivedAt: null }).where(eq(storedImages.id, row.id));
        await recordAssetSnapshot(tx, {
          assetId: row.id,
          actorUserId: actorId,
          changeType: "restored_archive",
          summary: row.title || row.originalName || "",
        });
        updatedIds.push(row.id);
      } else if (command.action === "approve") {
        if (row.archivedAt || row.approvedAt) {
          skipped += 1;
          continue;
        }
        await ensureAssetBaseline(tx, row.id, actorId);
        await tx.update(storedImages).set({ approvedAt: new Date() }).where(eq(storedImages.id, row.id));
        await recordAssetSnapshot(tx, {
          assetId: row.id,
          actorUserId: actorId,
          changeType: "asset_approved",
          summary: row.title || row.originalName || "",
        });
        updatedIds.push(row.id);
      } else if (command.action === "move") {
        if (row.folder === command.folder) {
          skipped += 1;
          continue;
        }
        await ensureAssetBaseline(tx, row.id, actorId);
        await tx.update(storedImages).set({ folder: command.folder }).where(eq(storedImages.id, row.id));
        await recordAssetSnapshot(tx, {
          assetId: row.id,
          actorUserId: actorId,
          changeType: "edited",
          summary: row.title || row.originalName || "",
        });
        updatedIds.push(row.id);
      } else if (command.action === "delete") {
        if (!row.archivedAt) {
          skipped += 1;
          continue;
        }
        const purged = await purgeArchivedAssetTx(tx, {
          id: row.id,
          universeId,
          ownerUserId: projectOwnerId,
        });
        if (!purged) {
          blockedIds.push(row.id);
          continue;
        }
        objectsToDelete.push({
          ownerUserId: projectOwnerId,
          universeId,
          assetType: row.assetType,
          id: row.id,
        });
        updatedIds.push(row.id);
      }
    }

    return {
      action: command.action,
      updated: updatedIds.length,
      updatedIds,
      skipped,
      blockedIds,
    };
  });

  if (objectsToDelete.length > 0) {
    await Promise.allSettled(
      objectsToDelete.map((obj) => deleteAssetObject(obj.ownerUserId, obj.universeId, obj.assetType, obj.id)),
    );
  }
  return result;
}

type DbTransaction = Parameters<Parameters<typeof editUniverseContent>[2]>[0];

export async function deleteArchivedAsset(actorId: string, assetId: string) {
  const file = await getAsset(actorId, assetId);
  await editUniverseContent(actorId, file.universeId, async (tx, _limits, projectOwnerId) => {
    const [locked] = await tx
      .select({ id: storedImages.id, archivedAt: storedImages.archivedAt })
      .from(storedImages)
      .where(and(eq(storedImages.id, assetId), eq(storedImages.ownerUserId, projectOwnerId)))
      .for("update");
    if (!locked) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    if (!locked.archivedAt) throw new ApiError(409, "ASSET_NOT_ARCHIVED", "errors.conflict");
    const purged = await purgeArchivedAssetTx(tx, {
      id: assetId,
      universeId: file.universeId,
      ownerUserId: projectOwnerId,
    });
    if (!purged) {
      throw new ApiError(409, "ASSET_IN_USE", "errors.conflict");
    }
  });
  await deleteAssetObject(file.storageOwnerId, file.universeId, file.assetType, file.id).catch(() => undefined);
  return { id: file.id, deleted: true as const };
}

async function cleanupOverdueUploads(tx: DbTransaction, ownerId: string) {
  const cutoff = new Date(Date.now() - 30 * 60_000);
  const overdue = await tx.select({ id: storedImages.id, universeId: storedImages.universeId, type: storedImages.assetType }).from(storedImages).where(and(
    eq(storedImages.ownerUserId, ownerId), isNull(storedImages.readyAt),
    isNull(storedImages.generationJobId), lt(storedImages.createdAt, cutoff),
    notExists(tx.select({ id: renderJobs.id }).from(renderJobs).where(eq(renderJobs.outputAssetId, storedImages.id))),
  )).for("update").limit(10);
  for (const entry of overdue) {
    const paths = await assetFiles(ownerId, entry.universeId, entry.type, entry.id, true);
    await Promise.all([
      rm(paths.temporary, { force: true }),
      deleteAssetObject(ownerId, entry.universeId, entry.type, entry.id).catch(() => undefined),
    ]);
    await tx.delete(storedImages).where(eq(storedImages.id, entry.id));
  }
}

async function reserveImage(ownerId: string, universeId: string, bytes: number) {
  return editUniverseContent(ownerId, universeId, async (tx, limits) => {
    await cleanupOverdueUploads(tx, ownerId);
    await enforceAccountCapacity(tx, ownerId, limits);
    return reserveImageBytes(tx, ownerId, universeId, bytes, limits);
  });
}

export async function uploadImage(ownerId: string, universeId: string, request: Request) {
  await requireUniverseOwner(ownerId, universeId);
  const reserved = imageReservationSize(request);
  const id = await reserveImage(ownerId, universeId, reserved);
  let paths: Awaited<ReturnType<typeof imageFiles>> | undefined;
  let committed = false;
  let objectCommitted = false;

  try {
    paths = await imageFiles(ownerId, universeId, id, true);
    const image = await receiveImage(request, paths.temporary, reserved);
    await commitStagedAsset(ownerId, universeId, "image", id, paths.temporary, image.bytes, image.sha256, image.mime);
    objectCommitted = true;
    const result = await editUniverseContent(ownerId, universeId, async (tx) => {
      const [file] = await tx.update(storedImages).set({ ...image, readyAt: new Date() })
        .where(and(eq(storedImages.id, id), isNull(storedImages.readyAt))).returning(safeFields);
      if (!file) throw new ApiError(409, "UPLOAD_EXPIRED", "errors.uploadExpired");
      await recordAssetSnapshot(tx, {
        assetId: id,
        actorUserId: ownerId,
        changeType: "created",
        summary: file.title || file.originalName || "",
      });
      return file;
    });
    committed = true;
    return result;
  } finally {
    if (!committed) {
      try {
        const [released] = await getDatabase().delete(storedImages)
          .where(and(eq(storedImages.id, id), isNull(storedImages.readyAt))).returning({ id: storedImages.id });
        if (released || objectCommitted) await deleteAssetObject(ownerId, universeId, "image", id).catch(() => undefined);
      } catch {
        console.error("[storage] Image reservation requires recovery.");
      }
    }
    if (paths) {
      await rm(paths.temporary, { force: true }).catch(() => console.error("[storage] Temporary image cleanup failed."));
    }
  }
}

export async function uploadMedia(ownerId: string, universeId: string, request: Request, type: "audio" | "video") {
  await requireUniverseOwner(ownerId, universeId);
  const reserved = mediaReservationSize(request, type);
  const id = await editUniverseContent(ownerId, universeId, async (tx, limits) => {
    await cleanupOverdueUploads(tx, ownerId);
    await enforceAccountCapacity(tx, ownerId, limits);
    return reserveImageBytes(tx, ownerId, universeId, reserved, limits, undefined, type, "upload");
  });
  let paths: Awaited<ReturnType<typeof assetFiles>> | undefined;
  let committed = false;
  let objectCommitted = false;
  try {
    paths = await assetFiles(ownerId, universeId, type, id, true);
    const media = await receiveMedia(request, paths.temporary, reserved, type);
    await commitStagedAsset(ownerId, universeId, type, id, paths.temporary, media.bytes, media.sha256, media.mime);
    objectCommitted = true;
    const saved = await editUniverseContent(ownerId, universeId, async (tx) => {
      const [file] = await tx.update(storedImages).set({ ...media, readyAt: new Date() })
        .where(and(eq(storedImages.id, id), isNull(storedImages.readyAt))).returning(safeFields);
      if (!file) throw new ApiError(409, "UPLOAD_EXPIRED", "errors.uploadExpired");
      await recordAssetSnapshot(tx, {
        assetId: id,
        actorUserId: ownerId,
        changeType: "created",
        summary: file.title || file.originalName || "",
      });
      return file;
    });
    committed = true;
    return saved;
  } finally {
    if (!committed) {
      try {
        const [released] = await getDatabase().delete(storedImages)
          .where(and(eq(storedImages.id, id), isNull(storedImages.readyAt))).returning({ id: storedImages.id });
        if (released || objectCommitted) await deleteAssetObject(ownerId, universeId, type, id).catch(() => undefined);
      } catch {
        console.error("[storage] Media reservation requires recovery.");
      }
    }
    if (paths) {
      await rm(paths.temporary, { force: true }).catch(() => console.error("[storage] Temporary media cleanup failed."));
    }
  }
}

async function getAsset(ownerId: string, id: string) {
  const [file] = await getDatabase().select({ ...safeFields, universeId: storedImages.universeId, storageOwnerId: storedImages.ownerUserId }).from(storedImages)
    .innerJoin(universes, eq(storedImages.universeId, universes.id)).where(and(
      eq(storedImages.id, id), universeAccessCondition(ownerId),
      isNotNull(storedImages.readyAt), isNull(universes.deletedAt),
    ));
  if (!file || !file.mime || !file.originalName) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return { ...file, mime: file.mime, originalName: file.originalName };
}

export async function approveImage(ownerId: string, id: string) {
  const file = await getAsset(ownerId, id);
  return editUniverseContent(ownerId, file.universeId, async (tx) => {
    const [currentRow] = await tx
      .select({ id: storedImages.id, archivedAt: storedImages.archivedAt })
      .from(storedImages)
      .where(eq(storedImages.id, id))
      .for("update");
    if (!currentRow || currentRow.archivedAt) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    await ensureAssetBaseline(tx, id, ownerId);
    const updated = await tx.update(storedImages).set({ approvedAt: new Date() }).where(and(
      eq(storedImages.id, id), isNull(storedImages.approvedAt), isNull(storedImages.archivedAt),
    )).returning({ id: storedImages.id });
    if (file.assetType === "video" || file.assetType === "image") {
      await tx.update(storedImages).set({ approvedAt: new Date() }).where(and(
        eq(storedImages.parentAssetId, id), eq(storedImages.universeId, file.universeId),
        eq(storedImages.renderSource, "extract"), isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt)));
    }
    if (file.generationJobId && (file.assetType === "image" || file.assetType === "video") && updated.length > 0) {
      const [job] = await tx.select({ parameters: generationQuotes.parameters }).from(generationJobs)
        .innerJoin(generationQuotes, eq(generationJobs.quoteId, generationQuotes.id))
        .where(and(eq(generationJobs.id, file.generationJobId), eq(generationJobs.universeId, file.universeId), eq(generationJobs.status, "COMPLETED")));
      const params = job?.parameters;
      if (params?.characterVersionId) {
        const [version] = await tx.select({ id: characterVersions.id, characterId: characterVersions.characterId,
          imageId: characterVersions.imageId, profile: characterVersions.profile, revision: characterVersions.revision }).from(characterVersions)
          .innerJoin(characters, eq(characterVersions.characterId, characters.id))
          .where(and(eq(characterVersions.id, params.characterVersionId), eq(characters.universeId, file.universeId)));
        if (file.assetType === "video" && version && params.targetSlot === "characterVideoId") {
          await tx
            .update(characterVersions)
            .set({ profile: { ...(version.profile ?? {}), videoIdAssetId: id }, revision: version.revision + 1 })
            .where(eq(characterVersions.id, version.id));
          await recordCharacterSnapshot(tx, {
            characterId: version.characterId,
            actorUserId: ownerId,
            changeType: "profile_edited",
            summary: "characterVideoId",
            versionId: version.id,
          });
        } else if (file.assetType === "image") {
          const normalizedTargetSlot =
            params.targetSlot === "masterSheetClassic" ? "masterSheet" : params.targetSlot;
          const slot = referenceSlots.find((value) => value === normalizedTargetSlot);
          if (version && slot) {
            await tx.insert(characterReferenceSlots).values({ versionId: version.id, slot, assetId: id, notes: "" })
              .onConflictDoUpdate({ target: [characterReferenceSlots.versionId, characterReferenceSlots.slot], set: { assetId: id } });
            if (!version.imageId && slot === "masterSheet") {
              await tx.update(characterVersions).set({ imageId: id }).where(eq(characterVersions.id, version.id));
            }
            await recordCharacterSnapshot(tx, { characterId: version.characterId, actorUserId: ownerId,
              changeType: "gallery_updated", summary: slot, versionId: version.id });
          } else if (version && typeof params.customLookIndex === "number" && params.characterRevision === version.revision) {
            const gallery = version.profile?.gallery ?? [];
            if (gallery[params.customLookIndex]) {
              const next = gallery.map((item, index) => index === params.customLookIndex ? { ...item, imageId: id } : item);
              await tx.update(characterVersions).set({ profile: { ...version.profile, gallery: next }, revision: version.revision + 1 })
                .where(eq(characterVersions.id, version.id));
              await recordCharacterSnapshot(tx, { characterId: version.characterId, actorUserId: ownerId,
                changeType: "gallery_updated", summary: gallery[params.customLookIndex].name, versionId: version.id });
            }
          }
        }
      }
    }
    if (updated.length > 0) {
      await recordAssetSnapshot(tx, {
        assetId: id,
        actorUserId: ownerId,
        changeType: "asset_approved",
        summary: file.title || file.originalName || "",
      });
    }
    return { id, approved: true };
  });
}

export async function serveAsset(
  ownerId: string, id: string, download: boolean, head: boolean,
  rangeHeader?: string | null,
) {
  const file = await getAsset(ownerId, id);
  const rangeMatch = rangeHeader?.match(/^bytes=(\d*)-(\d*)$/);
  if (rangeHeader && !rangeMatch) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.bytes}` } });
  let byteRange: { start: number; end: number } | undefined;
  if (rangeMatch) {
    const start = rangeMatch[1] ? Number(rangeMatch[1]) : Math.max(0, file.bytes - Number(rangeMatch[2] || 0));
    const end = rangeMatch[2] && rangeMatch[1] ? Math.min(file.bytes - 1, Number(rangeMatch[2])) : file.bytes - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= file.bytes || end < start) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.bytes}` } });
    }
    byteRange = { start, end };
  }
  const name = encodeURIComponent(file.originalName).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Content-Type": file.mime,
    "Accept-Ranges": "bytes",
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${name}`,
    "X-Content-Type-Options": "nosniff",
  });
  if (shouldUseLocalAccelRedirect()) {
    headers.set("X-Accel-Redirect", `/_private_media/${internalAssetKey(file.storageOwnerId, file.universeId, file.assetType, file.id)}`);
    return new Response(null, { headers });
  }
  headers.set("Content-Length", String(file.bytes));
  if (byteRange) {
    headers.set("Content-Length", String(byteRange.end - byteRange.start + 1));
    headers.set("Content-Range", `bytes ${byteRange.start}-${byteRange.end}/${file.bytes}`);
  }
  return new Response(head ? null : await openDevelopmentAsset(file.storageOwnerId, file.universeId, file.assetType, file.id, byteRange), {
    status: byteRange ? 206 : 200, headers,
  });
}
