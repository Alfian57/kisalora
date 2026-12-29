import "server-only";
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, max, or, sql, type AnyColumn } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { characters, locations, storedImages, stories, universes, worldRecords, worldRecordVersions } from "@/db/schema";
import { checkLinks, invalidReference } from "@/modules/story/links";
import { recordWorldRecordSnapshot } from "@/modules/history/entity-history";
import { ApiError } from "@/lib/api-error";
import { editUniverseContent, getUniverse, universeAccessCondition } from "@/modules/universe/service";
import type { Transaction } from "@/db/connect";
import type { recordCommand, recordInput } from "./contracts";
import { normalizeWorldProfile, worldProfileSchema, type WorldProfileUpdateInput } from "./world-profile";

const missing = () => new ApiError(404, "NOT_FOUND", "errors.notFound");

export async function listWorldRecords(ownerId: string, universeId: string) {
  await getUniverse(ownerId, universeId);
  const rows = await getDatabase().select({ record: worldRecords, version: worldRecordVersions })
    .from(worldRecords).innerJoin(worldRecordVersions, eq(worldRecordVersions.recordId, worldRecords.id))
    .innerJoin(universes, eq(universes.id, worldRecords.universeId))
    .where(and(eq(worldRecords.universeId, universeId), universeAccessCondition(ownerId), isNull(universes.deletedAt)))
    .orderBy(worldRecords.kind, worldRecords.createdAt, desc(worldRecordVersions.version));
  return [...Map.groupBy(rows, ({ record }) => record.id).values()].map((versions) => ({
    ...versions[0].record,
    profile: normalizeWorldProfile(versions[0].record.profile, versions[0].record.kind),
    versions: versions.map(({ version }) => version),
  }));
}

export const worldBrowseQuery = z.object({
  q: z.string().trim().max(120).default(""),
  kind: z.string().trim().max(48).optional(),
  cursor: z.string().regex(/^[lr]_[0-9a-f-]{36}$/i).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(24),
});
export type WorldBrowseQuery = z.output<typeof worldBrowseQuery>;

export async function browseWorldPage(ownerId: string, universeId: string, query: WorldBrowseQuery) {
  const db = getDatabase();
  await getUniverse(ownerId, universeId);
  const term = query.q.replace(/[\\%_]/g, "\\$&");
  const activeKind = query.kind?.trim() || undefined;
  const includeLocations = !activeKind || activeKind === "location";
  const includeRecords = !activeKind || activeKind !== "location";
  const locationTitle = sql<string>`coalesce((select lv.description from location_versions lv where lv.location_id = ${locations.id} order by lv.version_no desc limit 1), '')`;
  const recordTitle = sql<string>`coalesce((select rv.title from world_record_versions rv where rv.record_id = ${worldRecords.id} order by rv.version_number desc limit 1), '')`;
  const locationWhere = and(eq(locations.universeId, universeId), universeAccessCondition(ownerId), isNull(universes.deletedAt),
    query.q ? or(ilike(locations.name, `%${term}%`), ilike(locationTitle, `%${term}%`)) : undefined);
  const recordWhere = and(eq(worldRecords.universeId, universeId), universeAccessCondition(ownerId), isNull(universes.deletedAt),
    query.q ? ilike(recordTitle, `%${term}%`) : undefined);
  const filteredRecordWhere = activeKind && activeKind !== "location"
    ? and(recordWhere, eq(worldRecords.kind, activeKind))
    : recordWhere;
  const [locationCountRows, recordCountRows] = await Promise.all([
    db.select({ value: count() }).from(locations).innerJoin(universes, eq(locations.universeId, universes.id)).where(locationWhere),
    db.select({ kind: worldRecords.kind, value: count() }).from(worldRecords).innerJoin(universes, eq(worldRecords.universeId, universes.id))
      .where(recordWhere).groupBy(worldRecords.kind),
  ]);
  const locationCount = locationCountRows[0]?.value ?? 0;
  const counts = Object.fromEntries(recordCountRows.map((row) => [row.kind, row.value]));
  const total = (includeLocations ? locationCount : 0)
    + (includeRecords
      ? (activeKind ? (counts[activeKind] ?? 0) : recordCountRows.reduce((sum, row) => sum + row.value, 0))
      : 0);
  const totalPages = Math.max(1, Math.ceil(total / query.limit));
  const useCursor = Boolean(query.cursor && !query.page);
  const currentPage = useCursor ? 1 : Math.min(Math.max(1, query.page ?? 1), totalPages);
  const offset = useCursor ? 0 : (currentPage - 1) * query.limit;
  const fetchLimit = offset + query.limit + 1;

  const l = useCursor && query.cursor?.startsWith("l_");
  const rank = l ? 0 : 1;
  const anchorId = useCursor ? query.cursor?.slice(2) : undefined;
  const cursorCreatedAt = !anchorId ? undefined : l
    ? sql`(select cursor_location.created_at from locations cursor_location where cursor_location.id = ${anchorId}
        and cursor_location.universe_id = ${universeId} limit 1)`
    : sql`(select cursor_record.created_at from world_records cursor_record where cursor_record.id = ${anchorId}
        and cursor_record.universe_id = ${universeId} limit 1)`;
  const after = (createdAt: AnyColumn, id: AnyColumn, sourceRank: number) => !anchorId || !cursorCreatedAt ? undefined
    : sql`(${createdAt} > ${cursorCreatedAt} or (${createdAt} = ${cursorCreatedAt} and
      (${id} > ${anchorId} or (${id} = ${anchorId} and ${sourceRank} > ${rank}))))`;
  const [locationRows, recordRows] = await Promise.all([
    includeLocations
      ? db.select({ id: locations.id, kind: sql<"location">`'location'`, name: locations.name, image: sql<string | null>`(
        select lv.image_id from location_versions lv where lv.location_id = ${locations.id} order by lv.version_no desc limit 1)`,
        archivedAt: sql<Date | null>`null`, createdAt: sql<string>`(extract(epoch from ${locations.createdAt}) * 1000000)::bigint`,
      }).from(locations).innerJoin(universes, eq(locations.universeId, universes.id))
        .where(and(locationWhere, after(locations.createdAt, locations.id, 0))).orderBy(asc(locations.createdAt), asc(locations.id)).limit(fetchLimit)
      : Promise.resolve([]),
    includeRecords
      ? db.select({ id: worldRecords.id, kind: worldRecords.kind, name: recordTitle,
        image: sql<string | null>`(select rv.reference_id from world_record_versions rv where rv.record_id = ${worldRecords.id} order by rv.version_number desc limit 1)`,
        archivedAt: worldRecords.archivedAt, createdAt: sql<string>`(extract(epoch from ${worldRecords.createdAt}) * 1000000)::bigint`,
      }).from(worldRecords).innerJoin(universes, eq(worldRecords.universeId, universes.id))
        .where(and(filteredRecordWhere, after(worldRecords.createdAt, worldRecords.id, 1))).orderBy(asc(worldRecords.createdAt), asc(worldRecords.id)).limit(fetchLimit)
      : Promise.resolve([]),
  ]);
  const sorted = [...locationRows, ...recordRows].sort((a, b) => {
    const left = BigInt(a.createdAt);
    const right = BigInt(b.createdAt);
    return (left < right ? -1 : left > right ? 1 : 0)
      || a.id.localeCompare(b.id) || (a.kind === "location" ? -1 : b.kind === "location" ? 1 : 0);
  });
  const rows = sorted.slice(offset, offset + query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  const nextCursor = rows.length > query.limit && last ? `${last.kind === "location" ? "l" : "r"}_${last.id}` : null;
  return {
    items: page.map((row) => {
      const rest = { ...row };
      delete (rest as { createdAt?: unknown }).createdAt;
      return rest as Omit<typeof row, "createdAt">;
    }),
    total,
    page: currentPage,
    totalPages,
    limit: query.limit,
    counts: { location: locationCountRows[0]?.value ?? 0, ...counts },
    nextCursor,
  };
}

type NewVersion = Omit<z.output<typeof recordInput>, "kind">;

async function addRecordVersion(tx: Transaction, recordId: string, ownerId: string, universeId: string, fields: NewVersion, version: number, draft?: { versionId: string; revision: number }) {
  const { title, description, referenceId: rawReferenceId, referenceImageIds: rawReferenceImageIds, ...restDetails } = fields;
  const uniqueRefs = rawReferenceImageIds !== undefined
    ? [...new Set(rawReferenceImageIds.filter(Boolean))].slice(0, 6)
    : undefined;
  const referenceId = uniqueRefs !== undefined ? (uniqueRefs[0] ?? null) : rawReferenceId;
  const details = uniqueRefs !== undefined
    ? (uniqueRefs.length > 0 ? { ...restDetails, referenceImageIds: uniqueRefs } : restDetails)
    : restDetails;
  const history = details.history ?? [];
  if (details.relatedRecordId === recordId) throw invalidReference();
  await checkLinks(tx, universeId, {
    records: [details.relatedRecordId], stories: [details.storyId, ...history.map((row) => row.storyId)],
    locations: [details.locationId, ...history.map((row) => row.locationId)],
    characters: [details.ownerId, ...history.map((row) => row.ownerId)],
  });
  const imageIds = [...new Set([referenceId, ...(uniqueRefs ?? [])].filter((id): id is string => Boolean(id)))];
  if (imageIds.length) {
    const refs = await tx.select({ id: storedImages.id }).from(storedImages).where(and(
      inArray(storedImages.id, imageIds), eq(storedImages.ownerUserId, ownerId), eq(storedImages.universeId, universeId),
      eq(storedImages.assetType, "image"), isNotNull(storedImages.approvedAt), isNull(storedImages.archivedAt),
    ));
    if (refs.length !== imageIds.length) throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
  }
  if (draft) {
    const now = new Date();
    const [updated] = await tx.update(worldRecordVersions).set({
      title,
      description,
      referenceId,
      details,
      approvedAt: sql`coalesce(${worldRecordVersions.approvedAt}, ${now})`,
      revision: draft.revision + 1,
    })
      .where(and(eq(worldRecordVersions.id, draft.versionId), eq(worldRecordVersions.recordId, recordId),
        eq(worldRecordVersions.revision, draft.revision)))
      .returning({ id: worldRecordVersions.id });
    if (!updated) throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
    return updated;
  }
  const [result] = await tx.insert(worldRecordVersions).values({
    recordId, version, title, description, referenceId, details, approvedAt: new Date(),
  }).returning({ id: worldRecordVersions.id });
  return result;
}

export async function createWorldRecord(ownerId: string, universeId: string, { kind, ...fields }: z.output<typeof recordInput>) {
  return editUniverseContent(ownerId, universeId, async (tx, _limits, projectOwnerId) => {
    const [{ used }] = await tx.select({ used: count() }).from(worldRecords).where(eq(worldRecords.universeId, universeId));
    if (used >= 200) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    const [record] = await tx.insert(worldRecords).values({ kind, universeId, activeVersion: 1 }).returning({ id: worldRecords.id });
    const created = await addRecordVersion(tx, record.id, projectOwnerId, universeId, fields, 1);
    await recordWorldRecordSnapshot(tx, {
      recordId: record.id,
      actorUserId: ownerId,
      changeType: "created",
      versionId: created.id,
    });
    return { id: record.id, versionId: created.id };
  }, true);
}

export async function updateWorldRecord(ownerId: string, id: string, input: z.output<typeof recordCommand>) {
  const [entry] = await getDatabase().select({ universeId: worldRecords.universeId }).from(worldRecords)
    .innerJoin(universes, eq(universes.id, worldRecords.universeId))
    .where(and(eq(worldRecords.id, id), universeAccessCondition(ownerId), isNull(universes.deletedAt)));
  if (!entry) throw missing();
  return editUniverseContent(ownerId, entry.universeId, async (tx, limits, projectOwnerId) => {
    const [record] = await tx.select().from(worldRecords).where(eq(worldRecords.id, id));
    if (!record) throw missing();
    if (input.action === "archive" || input.action === "restore") {
      await tx.update(worldRecords).set({ archivedAt: input.action === "archive" ? new Date() : null }).where(eq(worldRecords.id, id));
      await recordWorldRecordSnapshot(tx, {
        recordId: id,
        actorUserId: ownerId,
        changeType: input.action === "archive" ? "archived" : "restored_archive",
      });
      return { id };
    }
    if (record.archivedAt) throw missing();
    if (input.action === "edit") {
      const { action, versionId, revision, ...fields } = input;
      if (action === "edit") {
        const updated = await addRecordVersion(tx, id, projectOwnerId, entry.universeId, fields, 0, { versionId, revision });
        await recordWorldRecordSnapshot(tx, {
          recordId: id,
          actorUserId: ownerId,
          changeType: "edited",
          versionId: updated.id,
        });
        return { id, versionId: updated.id };
      }
    }
    if (input.action === "version") {
      const [{ latest }] = await tx.select({ latest: max(worldRecordVersions.version) }).from(worldRecordVersions)
        .where(eq(worldRecordVersions.recordId, id));
      const version = (latest ?? 0) + 1;
      if (version > limits.versions) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
      const { action, ...fields } = input;
      if (action === "version") {
        const created = await addRecordVersion(tx, id, projectOwnerId, entry.universeId, fields, version);
        await tx.update(worldRecords).set({ activeVersion: version }).where(eq(worldRecords.id, id));
        await recordWorldRecordSnapshot(tx, {
          recordId: id,
          actorUserId: ownerId,
          changeType: "edited",
          versionId: created.id,
        });
        return { id, versionId: created.id };
      }
    }
    if (input.action === "approve") {
      const [version] = await tx.select().from(worldRecordVersions)
        .where(and(eq(worldRecordVersions.id, input.versionId), eq(worldRecordVersions.recordId, id)));
      if (!version) throw missing();
      if (input.revision !== undefined && version.revision !== input.revision) throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
      if (!version.approvedAt) await tx.update(worldRecordVersions).set({ approvedAt: new Date() }).where(eq(worldRecordVersions.id, version.id));
      await tx.update(worldRecords).set({ activeVersion: version.version }).where(eq(worldRecords.id, id));
    }
    return { id };
  }, input.action === "version");
}

export async function updateWorldRecordProfile(
  actorId: string,
  recordId: string,
  input: WorldProfileUpdateInput,
) {
  const [parent] = await getDatabase()
    .select({ id: worldRecords.id, universeId: worldRecords.universeId, kind: worldRecords.kind })
    .from(worldRecords)
    .innerJoin(universes, eq(universes.id, worldRecords.universeId))
    .where(and(eq(worldRecords.id, recordId), universeAccessCondition(actorId), isNull(universes.deletedAt)))
    .limit(1);
  if (!parent) throw missing();

  return editUniverseContent(actorId, parent.universeId, async (tx) => {
    const [existing] = await tx.select({
      id: worldRecords.id,
      kind: worldRecords.kind,
      archivedAt: worldRecords.archivedAt,
      profileRevision: worldRecords.profileRevision,
    }).from(worldRecords)
      .where(and(eq(worldRecords.id, recordId), eq(worldRecords.universeId, parent.universeId)))
      .for("update");
    if (!existing || existing.archivedAt) throw missing();
    if (existing.profileRevision !== input.revision) {
      throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
    }

    const normalized = normalizeWorldProfile(worldProfileSchema.parse(input.profile), existing.kind);
    if (normalized.relations.some((rel) => rel.recordId === recordId)) {
      throw invalidReference();
    }

    const charIds = [...new Set(normalized.linkedCharacterIds)];
    if (charIds.length) {
      const found = await tx.select({ id: characters.id }).from(characters)
        .where(and(eq(characters.universeId, parent.universeId), inArray(characters.id, charIds)));
      if (found.length !== charIds.length) throw invalidReference();
    }
    const locIds = [...new Set(normalized.linkedLocationIds)];
    if (locIds.length) {
      const found = await tx.select({ id: locations.id }).from(locations)
        .where(and(eq(locations.universeId, parent.universeId), inArray(locations.id, locIds)));
      if (found.length !== locIds.length) throw invalidReference();
    }
    const storyIds = [...new Set(normalized.linkedStoryIds)];
    if (storyIds.length) {
      const found = await tx.select({ id: stories.id }).from(stories)
        .where(and(eq(stories.universeId, parent.universeId), isNull(stories.deletedAt), inArray(stories.id, storyIds)));
      if (found.length !== storyIds.length) throw invalidReference();
    }
    const relRecordIds = [...new Set(normalized.relations.map((rel) => rel.recordId))];
    if (relRecordIds.length) {
      const found = await tx.select({ id: worldRecords.id }).from(worldRecords)
        .where(and(eq(worldRecords.universeId, parent.universeId), inArray(worldRecords.id, relRecordIds)));
      if (found.length !== relRecordIds.length) throw invalidReference();
    }

    const [updated] = await tx.update(worldRecords).set({
      profile: normalized,
      profileRevision: existing.profileRevision + 1,
    }).where(eq(worldRecords.id, recordId)).returning({
      id: worldRecords.id,
      kind: worldRecords.kind,
      profile: worldRecords.profile,
      profileRevision: worldRecords.profileRevision,
    });

    await recordWorldRecordSnapshot(tx, {
      recordId,
      actorUserId: actorId,
      changeType: "profile_edited",
    });

    return {
      id: updated.id,
      profile: normalizeWorldProfile(updated.profile, updated.kind),
      profileRevision: updated.profileRevision,
    };
  });
}
