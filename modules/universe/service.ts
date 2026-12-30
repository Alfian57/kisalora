import "server-only";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  characterReferenceSlots, characterRelationships, characterVersions, characters, dialogueLines, exportJobs, generationJobs, generationQuotes,
  locationConnections, locationVersions, locations, organizationMembers, portfolioEntries, projectFolders, projectTemplates, renderJobs, scenes, shots, storedImages,
  stories, storyAcknowledgments, storyTimelines, timelineCheckpoints, universeInvitations, universeMembers,
  universePreferences, universes, user, worldRecordVersions, worldRecords,
} from "@/db/schema";
import { ApiError } from "@/lib/http";
import { invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { deleteStoredObject, removeUniverseStorage } from "@/modules/asset/storage";
import type { PlanLimits } from "@/modules/plans/catalog";
import { enforceAccountCapacity, enforceCount, readEffectivePlan, type Transaction } from "@/modules/plans/entitlements";
import { buildCreativeConfigFromPreset, getThemeStarterPack } from "./creative-config";
import type { universeInput, universeListQuery, universeUpdate } from "./schemas";
import { instantiateTemplate } from "./templates-apply";
import type { TemplateOrigin } from "./template-contracts";
import { seedVerdant } from "./verdant";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import { universeAccessCondition } from "./access";

export { universeAccessCondition } from "./access";

const fields = {
  id: universes.id,
  ownerUserId: universes.ownerUserId,
  organizationId: universes.organizationId,
  name: universes.name,
  description: universes.description,
  genre: universes.genre,
  projectLanguage: universes.projectLanguage,
  creativeConfig: universes.creativeConfig,
  coverAssetId: universes.coverAssetId,
  revision: universes.revision,
  archivedAt: universes.archivedAt,
  deletedAt: universes.deletedAt,
  createdAt: universes.createdAt,
  updatedAt: universes.updatedAt,
};

function owned(ownerId: string, id: string) {
  return and(eq(universes.ownerUserId, ownerId), eq(universes.id, id));
}

function missing() {
  return new ApiError(404, "NOT_FOUND", "errors.notFound");
}

export async function listUniverses(ownerId: string, query: z.infer<typeof universeListQuery>) {
  const db = getDatabase();
  const rows = await db.select(fields).from(universes).where(and(
    universeAccessCondition(ownerId),
    isNull(universes.deletedAt),
    query.archived === false ? isNull(universes.archivedAt) : undefined,
    query.cursor
      ? sql`(${universes.createdAt}, ${universes.id}) < (
          SELECT created_at, id FROM universes WHERE id = ${query.cursor} AND deleted_at IS NULL AND (
            owner_user_id = ${ownerId}
            OR EXISTS (SELECT 1 FROM universe_members members WHERE members.universe_id = universes.id AND members.user_id = ${ownerId})
            OR (universes.organization_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM organization_members om WHERE om.organization_id = universes.organization_id AND om.user_id = ${ownerId}
            ))
          )
        )`
      : undefined,
  )).orderBy(desc(universes.createdAt), desc(universes.id)).limit(query.limit + 1);

  const items = rows.slice(0, query.limit);
  return {
    items,
    nextCursor: rows.length > query.limit ? (items.at(-1)?.id ?? null) : null,
  };
}

export async function getUniverse(ownerId: string, id: string) {
  const [entry] = await getDatabase().select(fields).from(universes)
    .where(and(universeAccessCondition(ownerId), eq(universes.id, id), isNull(universes.deletedAt))).limit(1);
  if (!entry) {
    throw missing();
  }
  return entry;
}

export async function requireUniverseOwner(actorId: string, id: string) {
  const project = await getUniverse(actorId, id);
  if (project.ownerUserId !== actorId) throw missing();
  return project;
}

export async function getUniverseRole(actorId: string, id: string) {
  const project = await getUniverse(actorId, id);
  if (project.ownerUserId === actorId) return "owner" as const;
  const [[membership], [orgMember]] = await Promise.all([
    getDatabase().select({ role: universeMembers.role }).from(universeMembers).where(and(
      eq(universeMembers.universeId, id), eq(universeMembers.userId, actorId),
    )).limit(1),
    project.organizationId
      ? getDatabase()
          .select({ role: organizationMembers.role })
          .from(organizationMembers)
          .where(and(eq(organizationMembers.organizationId, project.organizationId), eq(organizationMembers.userId, actorId)))
          .limit(1)
      : Promise.resolve([]),
  ]);
  // Match editUniverseContent SQL OR precedence: either direct or org edit access grants "editor".
  const directCanEdit = membership?.role === "editor";
  const orgCanEdit = Boolean(orgMember && orgMember.role !== "reviewer");
  if (directCanEdit || orgCanEdit) return "editor" as const;
  if (membership || orgMember) return "reviewer" as const;
  throw missing();
}

export async function createUniverse(ownerId: string, input: z.infer<typeof universeInput>) {
  const written: string[] = [];
  try {
    return await getDatabase().transaction(async (tx) => {
      await lockVerifiedOwner(tx, ownerId);
      const { limits } = await readEffectivePlan(tx, ownerId);
      await enforceAccountCapacity(tx, ownerId, limits);
      const [{ used }] = await tx.select({ used: count() }).from(universes)
        .where(and(eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)));
      enforceCount(used, limits.universes);
      const { template, templateId, folderId, themePreset, creativeConfig, ...details } = input;
      if (folderId) {
        const [folder] = await tx.select({ id: projectFolders.id }).from(projectFolders)
          .where(and(eq(projectFolders.id, folderId), eq(projectFolders.userId, ownerId))).for("key share");
        if (!folder) throw missing();
      }
      const presetLocale = details.projectLanguage.toLowerCase().startsWith("id") ? "id" : "en";
      const resolvedPreset = themePreset ?? (template === "verdant" ? "fantasy" : undefined);
      const resolvedConfig = creativeConfig
        ?? (resolvedPreset ? buildCreativeConfigFromPreset(resolvedPreset, presetLocale) : {});
      const pack = resolvedPreset ? getThemeStarterPack(resolvedPreset) : undefined;
      const presetGenre = pack ? (presetLocale === "id" ? pack.idCopy.genre : pack.en.genre) : "";

      let selectedTemplate: {
        id: string;
        scope: "personal" | "global";
        ownerUserId: string | null;
        sourceTemplateOrigin: TemplateOrigin;
        sourceTemplateId: string | null;
        snapshot: typeof projectTemplates.$inferSelect.snapshot;
      } | undefined;
      let sourceTemplateOrigin: TemplateOrigin = "original";
      let sourceTemplateId: string | null = null;

      if (templateId) {
        const [foundTemplate] = await tx.select({
          id: projectTemplates.id,
          scope: projectTemplates.scope,
          ownerUserId: projectTemplates.ownerUserId,
          sourceTemplateOrigin: projectTemplates.sourceTemplateOrigin,
          sourceTemplateId: projectTemplates.sourceTemplateId,
          snapshot: projectTemplates.snapshot,
        }).from(projectTemplates).where(and(
          eq(projectTemplates.id, templateId),
          or(
            and(eq(projectTemplates.scope, "global"), eq(projectTemplates.published, true)),
            and(eq(projectTemplates.scope, "personal"), eq(projectTemplates.ownerUserId, ownerId)),
            sql`EXISTS (
              SELECT 1 FROM community_template_unlocks mp
              INNER JOIN community_template_listings ml ON ml.id = mp.listing_id
              WHERE ml.template_id = ${projectTemplates.id} AND mp.member_user_id = ${ownerId}
            )`,
          ),
        )).limit(1);
        if (!foundTemplate) throw missing();
        selectedTemplate = foundTemplate;
        if (foundTemplate.scope === "global") {
          sourceTemplateOrigin = "global_template";
          sourceTemplateId = foundTemplate.id;
        } else if (foundTemplate.ownerUserId !== ownerId) {
          sourceTemplateOrigin = "community_template";
          sourceTemplateId = foundTemplate.id;
        } else {
          sourceTemplateOrigin = foundTemplate.sourceTemplateOrigin;
          sourceTemplateId = foundTemplate.sourceTemplateId;
        }
      } else if (template !== "blank") {
        sourceTemplateOrigin = "verdant";
      }

      const [entry] = await tx.insert(universes).values({
        ...details,
        genre: details.genre || presetGenre,
        creativeConfig: resolvedConfig,
        ownerUserId: ownerId,
        sourceTemplateOrigin,
        sourceTemplateId,
      }).returning(fields);
      if (folderId) await tx.insert(universePreferences).values({ userId: ownerId, universeId: entry.id, folderId });
      if (selectedTemplate) {
        const { coverAssetId, masterStyleAssetId } = await instantiateTemplate(
          tx, ownerId, entry.id, selectedTemplate.id, selectedTemplate.snapshot, limits, written,
        );
        const templateCreative = !creativeConfig && !themePreset && selectedTemplate.snapshot.creativeConfig
          ? { ...selectedTemplate.snapshot.creativeConfig, masterStyleAssetId }
          : undefined;
        if (coverAssetId || templateCreative) {
          const patch: Partial<typeof universes.$inferInsert> = {};
          if (coverAssetId) patch.coverAssetId = coverAssetId;
          if (templateCreative) patch.creativeConfig = templateCreative;
          await tx.update(universes).set(patch).where(eq(universes.id, entry.id));
          return {
            ...entry,
            ...(coverAssetId ? { coverAssetId } : {}),
            ...(templateCreative ? { creativeConfig: templateCreative } : {}),
          };
        }
        return entry;
      }
      if (template === "blank") return entry;
      const coverAssetId = await seedVerdant(tx, ownerId, entry.id, entry.projectLanguage, limits, written);
      await tx.update(universes).set({ coverAssetId }).where(eq(universes.id, entry.id));
      return { ...entry, coverAssetId };
    });
  } catch (error) {
    await Promise.allSettled(written.map((objectKey) => deleteStoredObject(objectKey)));
    throw error;
  }
}

export async function editUniverseContent<T>(
  ownerId: string,
  id: string,
  edit: (tx: Transaction, limits: PlanLimits, projectOwnerId: string) => Promise<T>,
  addsContent = false,
) {
  const result = await getDatabase().transaction(async (tx) => {
    const writable = and(
      eq(universes.id, id), isNull(universes.deletedAt), isNull(universes.archivedAt),
      or(
        eq(universes.ownerUserId, ownerId),
        sql`EXISTS (
          SELECT 1 FROM universe_members members WHERE members.universe_id = ${universes.id}
            AND members.user_id = ${ownerId} AND members.role = 'editor'
        )`,
        sql`(${universes.organizationId} IS NOT NULL AND EXISTS (
          SELECT 1 FROM organization_members om WHERE om.organization_id = ${universes.organizationId}
            AND om.user_id = ${ownerId} AND om.role IN ('owner', 'admin', 'editor')
        ))`,
      ),
    );
    const project = tx.select({ ownerUserId: universes.ownerUserId }).from(universes).where(writable);
    const [candidate] = await project;
    if (!candidate) throw missing();
    // Lock the accounts before the project, as render and generation do. Stable
    // ordering also handles two owners editing each other's projects.
    const accounts = await tx.select({ id: user.id, verified: user.emailVerified }).from(user)
      .where(inArray(user.id, [...new Set([ownerId, candidate.ownerUserId])])).orderBy(asc(user.id)).for("update");
    if (!accounts.find((account) => account.id === ownerId)?.verified) {
      throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");
    }
    const [universe] = await tx.select({ ownerUserId: universes.ownerUserId }).from(universes).where(writable).for("update");
    if (!universe) throw missing();
    const { limits } = await readEffectivePlan(tx, universe.ownerUserId);
    if (addsContent) await enforceAccountCapacity(tx, universe.ownerUserId, limits);
    return edit(tx, limits, universe.ownerUserId);
  });
  await invalidateCacheTags([CacheTag.universeAnalytics(id)]).catch(() => undefined);
  return result;
}

export async function updateUniverse(ownerId: string, id: string, input: z.infer<typeof universeUpdate>) {
  const { revision, ...changes } = input;
  const entry = await getDatabase().transaction(async (tx) => {
    const [project] = await tx.select({ revision: universes.revision }).from(universes)
      .where(and(owned(ownerId, id), isNull(universes.deletedAt), isNull(universes.archivedAt))).for("update");
    if (!project) throw missing();
    if (project.revision !== revision) throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
    if (changes.coverAssetId) {
      const [cover] = await tx.select({ id: storedImages.id }).from(storedImages).where(and(
        eq(storedImages.id, changes.coverAssetId), eq(storedImages.ownerUserId, ownerId),
        eq(storedImages.universeId, id), eq(storedImages.assetType, "image"),
        isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt),
      )).for("share");
      if (!cover) throw missing();
    }
    const masterStyleId = changes.creativeConfig?.masterStyleAssetId;
    if (masterStyleId) {
      const [styleAsset] = await tx.select({ id: storedImages.id }).from(storedImages).where(and(
        eq(storedImages.id, masterStyleId), eq(storedImages.ownerUserId, ownerId),
        eq(storedImages.universeId, id), eq(storedImages.assetType, "image"),
        isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt),
      )).for("share");
      if (!styleAsset) throw missing();
    }
    const [updated] = await tx.update(universes).set({
      ...changes, updatedAt: new Date(), revision: revision + 1,
    }).where(owned(ownerId, id)).returning(fields);
    return updated;
  });
  await invalidateCacheTags([CacheTag.universeAnalytics(id)]).catch(() => undefined);
  return entry;
}

export async function setUniverseState(ownerId: string, id: string, state: "archive" | "restore", restorePrivate = false) {
  const now = new Date();
  const changes = {
    archive: { archivedAt: sql`coalesce(${universes.archivedAt}, ${now.toISOString()}::timestamptz)` },
    restore: { archivedAt: null },
  };
  let affectedCreatorSlug: string | null = null;
  const entry = await getDatabase().transaction(async (tx) => {
    const [updated] = await tx.update(universes).set({
      ...changes[state], updatedAt: now, revision: sql`${universes.revision} + 1`,
    }).where(and(owned(ownerId, id), isNull(universes.deletedAt))).returning(fields);
    if (!updated) throw missing();
    const [portfolioLink] = await tx
      .select({ slug: sql<string>`(SELECT slug FROM creator_profiles WHERE id = ${portfolioEntries.profileId} LIMIT 1)` })
      .from(portfolioEntries)
      .where(eq(portfolioEntries.universeId, id))
      .limit(1);
    affectedCreatorSlug = portfolioLink?.slug ?? null;
    if (state === "restore" && restorePrivate) {
      await tx.update(portfolioEntries).set({ published: false, updatedAt: now }).where(eq(portfolioEntries.universeId, id));
    }
    return updated;
  });
  const tagsToInvalidate = [CacheTag.universeAnalytics(id)];
  if (affectedCreatorSlug) {
    tagsToInvalidate.push(CacheTag.portfolioCreator(affectedCreatorSlug));
  }
  await invalidateCacheTags(tagsToInvalidate, { revalidateNext: Boolean(affectedCreatorSlug) }).catch(() => undefined);
  return entry;
}

export async function deleteUniverse(ownerId: string, id: string) {
  const now = new Date();
  let affectedCreatorSlug: string | null = null;
  const result = await getDatabase().transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [project] = await tx.select(fields).from(universes)
      .where(and(owned(ownerId, id), isNull(universes.deletedAt))).for("update");
    if (!project) throw missing();

    const [activeGen] = await tx.select({ id: generationJobs.id }).from(generationJobs).where(and(
      eq(generationJobs.universeId, id),
      inArray(generationJobs.status, ["QUEUED", "PROCESSING", "SAVING", "RECONCILIATION"]),
    )).limit(1);
    const [activeRender] = !activeGen
      ? await tx.select({ id: renderJobs.id }).from(renderJobs).where(and(
          eq(renderJobs.universeId, id),
          inArray(renderJobs.status, ["QUEUED", "PROCESSING"]),
        )).limit(1)
      : [];
    if (activeGen || activeRender) {
      throw new ApiError(409, "UNIVERSE_HAS_ACTIVE_JOBS", "errors.conflict");
    }

    const [portfolioLink] = await tx
      .select({ slug: sql<string>`(SELECT slug FROM creator_profiles WHERE id = ${portfolioEntries.profileId} LIMIT 1)` })
      .from(portfolioEntries)
      .where(eq(portfolioEntries.universeId, id))
      .limit(1);
    affectedCreatorSlug = portfolioLink?.slug ?? null;

    await tx.update(universes).set({ coverAssetId: null }).where(owned(ownerId, id));
    await tx.delete(universePreferences).where(eq(universePreferences.universeId, id));
    await tx.delete(universeMembers).where(eq(universeMembers.universeId, id));
    await tx.delete(universeInvitations).where(eq(universeInvitations.universeId, id));
    await tx.delete(portfolioEntries).where(eq(portfolioEntries.universeId, id));

    await tx.update(generationJobs).set({ result: null }).where(eq(generationJobs.universeId, id));
    await tx.update(generationQuotes).set({ shotId: null, taskInput: null }).where(eq(generationQuotes.universeId, id));

    const storyRows = await tx.select({ id: stories.id }).from(stories).where(eq(stories.universeId, id));
    const storyIds = storyRows.map((row) => row.id);
    if (storyIds.length) {
      const sceneRows = await tx.select({ id: scenes.id }).from(scenes).where(inArray(scenes.storyId, storyIds));
      const sceneIds = sceneRows.map((row) => row.id);
      if (sceneIds.length) {
        const shotRows = await tx.select({ id: shots.id }).from(shots).where(inArray(shots.sceneId, sceneIds));
        const shotIds = shotRows.map((row) => row.id);
        if (shotIds.length) {
          await tx.delete(storyAcknowledgments).where(inArray(storyAcknowledgments.shotId, shotIds));
          await tx.delete(dialogueLines).where(inArray(dialogueLines.shotId, shotIds));
          await tx.delete(shots).where(inArray(shots.id, shotIds));
        }
        await tx.delete(scenes).where(inArray(scenes.id, sceneIds));
      }
      await tx.delete(storyTimelines).where(inArray(storyTimelines.storyId, storyIds));
      await tx.delete(timelineCheckpoints).where(inArray(timelineCheckpoints.storyId, storyIds));
      await tx.delete(stories).where(inArray(stories.id, storyIds));
    }

    await tx.delete(characterRelationships).where(eq(characterRelationships.universeId, id));

    const characterRows = await tx.select({ id: characters.id }).from(characters).where(eq(characters.universeId, id));
    const characterIds = characterRows.map((row) => row.id);
    if (characterIds.length) {
      const versionRows = await tx.select({ id: characterVersions.id }).from(characterVersions)
        .where(inArray(characterVersions.characterId, characterIds));
      const versionIds = versionRows.map((row) => row.id);
      if (versionIds.length) {
        await tx.delete(characterReferenceSlots).where(inArray(characterReferenceSlots.versionId, versionIds));
        await tx.delete(characterVersions).where(inArray(characterVersions.id, versionIds));
      }
      await tx.delete(characters).where(inArray(characters.id, characterIds));
    }

    await tx.delete(locationConnections).where(eq(locationConnections.universeId, id));

    const locationRows = await tx.select({ id: locations.id }).from(locations).where(eq(locations.universeId, id));
    const locationIds = locationRows.map((row) => row.id);
    if (locationIds.length) {
      await tx.delete(locationVersions).where(inArray(locationVersions.locationId, locationIds));
      await tx.delete(locations).where(inArray(locations.id, locationIds));
    }

    const recordRows = await tx.select({ id: worldRecords.id }).from(worldRecords).where(eq(worldRecords.universeId, id));
    const recordIds = recordRows.map((row) => row.id);
    if (recordIds.length) {
      await tx.delete(worldRecordVersions).where(inArray(worldRecordVersions.recordId, recordIds));
      await tx.delete(worldRecords).where(inArray(worldRecords.id, recordIds));
    }

    await tx.update(storedImages).set({ parentAssetId: null }).where(eq(storedImages.universeId, id));

    await tx.update(exportJobs).set({ status: "EXPIRED", storageKey: null, updatedAt: now })
      .where(eq(exportJobs.universeId, id));

    const [{ genJobs }] = await tx.select({ genJobs: count() }).from(generationJobs).where(eq(generationJobs.universeId, id));
    const [{ genQuotes }] = await tx.select({ genQuotes: count() }).from(generationQuotes).where(eq(generationQuotes.universeId, id));
    const [{ renders }] = await tx.select({ renders: count() }).from(renderJobs).where(eq(renderJobs.universeId, id));

    if (genJobs === 0 && genQuotes === 0 && renders === 0) {
      await tx.delete(storedImages).where(eq(storedImages.universeId, id));
      await tx.delete(universes).where(owned(ownerId, id));
      return { id, deleted: true as const };
    }

    // Retain only a hidden tombstone when historical generation/render jobs exist so
    // the append-only credit ledger and monthly render accounting remain intact.
    const renderAssetRows = await tx.select({ id: renderJobs.outputAssetId }).from(renderJobs).where(eq(renderJobs.universeId, id));
    const quoteRefRows = await tx.select({ id: generationQuotes.referenceId }).from(generationQuotes)
      .where(and(eq(generationQuotes.universeId, id), isNotNull(generationQuotes.referenceId)));
    const genAssetRows = await tx.select({ id: storedImages.id }).from(storedImages)
      .where(and(eq(storedImages.universeId, id), isNotNull(storedImages.generationJobId)));
    const pinnedIds = [...new Set([
      ...renderAssetRows.map((r) => r.id),
      ...quoteRefRows.flatMap((r) => r.id ? [r.id] : []),
      ...genAssetRows.map((r) => r.id),
    ])];
    await tx.delete(storedImages).where(and(
      eq(storedImages.universeId, id),
      pinnedIds.length ? notInArray(storedImages.id, pinnedIds) : undefined,
    ));
    if (pinnedIds.length) {
      await tx.update(storedImages).set({ archivedAt: now }).where(inArray(storedImages.id, pinnedIds));
    }
    await tx.update(universes).set({
      deletedAt: now, archivedAt: null, name: "[deleted]", description: "", updatedAt: now,
      revision: sql`${universes.revision} + 1`,
    }).where(owned(ownerId, id));
    return { id, deleted: true as const };
  });

  await removeUniverseStorage(ownerId, id).catch(() => undefined);
  const tagsToInvalidate = [CacheTag.universeAnalytics(id)];
  if (affectedCreatorSlug) {
    tagsToInvalidate.push(CacheTag.portfolioCreator(affectedCreatorSlug));
  }
  await invalidateCacheTags(tagsToInvalidate, { revalidateNext: Boolean(affectedCreatorSlug) }).catch(() => undefined);
  return result;
}

export async function listOwnedProjectLabels(ownerId: string, ids: string[]) {
  if (!ids.length) return [];
  return getDatabase().select({ id: universes.id, name: universes.name, archivedAt: universes.archivedAt })
    .from(universes).where(and(eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt), inArray(universes.id, ids)));
}
