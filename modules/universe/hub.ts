import "server-only";
import { and, asc, count, desc, eq, gt, ilike, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { projectFolders, projectTemplates, stories, universePreferences, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { projectPreferenceInput, type ProjectPreferenceInput } from "./preferences";
import { universeAccessCondition } from "./service";

const missing = () => new ApiError(404, "NOT_FOUND", "errors.notFound");
const folderFields = { id: projectFolders.id, name: projectFolders.name };
export const projectHubViews = ["all", "favorites", "shared", "archived"] as const;
export type ProjectHubView = typeof projectHubViews[number];

export const projectHubQuery = z.object({
  q: z.string().trim().max(120).default(""),
  folder: z.uuid().optional(),
  sort: z.enum(["recent", "last", "byName", "newest"]).default("recent"),
  layout: z.enum(["grid", "list"]).default("grid"),
  cursor: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(24),
});
export type ProjectHubQuery = z.output<typeof projectHubQuery>;

async function saveFolder(userId: string, name: string, id?: string) {
  try {
    const db = getDatabase();
    const [folder] = id
      ? await db.update(projectFolders).set({ name })
        .where(and(eq(projectFolders.userId, userId), eq(projectFolders.id, id))).returning(folderFields)
      : await db.insert(projectFolders).values({ userId, name }).returning(folderFields);
    if (!folder) throw missing();
    return folder;
  } catch (error) {
    const cause = error instanceof Error && error.cause || error;
    if (cause && typeof cause === "object" && "code" in cause && cause.code === "23505") {
      throw new ApiError(409, "FOLDER_EXISTS", "hub.folderExists");
    }
    throw error;
  }
}

export function createProjectFolder(userId: string, name: string) {
  return saveFolder(userId, name);
}

export function renameProjectFolder(userId: string, id: string, name: string) {
  return saveFolder(userId, name, id);
}

export async function deleteProjectFolder(userId: string, id: string) {
  // The FK clears folder_id. Projects, bookmarks and other users' filing remain intact.
  const [folder] = await getDatabase().delete(projectFolders)
    .where(and(eq(projectFolders.id, id), eq(projectFolders.userId, userId))).returning({ id: projectFolders.id });
  if (!folder) throw missing();
  return folder;
}

function preferenceJoin(userId: string) {
  return and(eq(universePreferences.universeId, universes.id), eq(universePreferences.userId, userId));
}

export async function getProjectPreferences(userId: string, universeId: string) {
  const [row] = await getDatabase().select({ preferences: universePreferences }).from(universes)
    .leftJoin(universePreferences, preferenceJoin(userId))
    .where(and(eq(universes.id, universeId), universeAccessCondition(userId), isNull(universes.deletedAt)));
  if (!row) throw missing();
  return row.preferences;
}

export async function updateProjectPreferences(userId: string, universeId: string, input: ProjectPreferenceInput) {
  const values = projectPreferenceInput.parse(input);
  return getDatabase().transaction(async (tx) => {
    const [project] = await tx.select({ id: universes.id }).from(universes)
      .where(and(eq(universes.id, universeId), universeAccessCondition(userId),
        isNull(universes.archivedAt), isNull(universes.deletedAt))).for("share");
    if (!project) throw missing();
    if (values.folderId) {
      const [folder] = await tx.select({ id: projectFolders.id }).from(projectFolders)
        .where(and(eq(projectFolders.id, values.folderId), eq(projectFolders.userId, userId))).for("key share");
      if (!folder) throw missing();
    }
    if (values.lastStoryId) {
      const [episode] = await tx.select({ id: stories.id }).from(stories).where(and(
        eq(stories.id, values.lastStoryId), eq(stories.universeId, universeId), isNull(stories.deletedAt),
      )).for("share");
      if (!episode) throw missing();
    }
    const lastOpenedAt = values.lastMode || values.lastStoryId || values.playheadMs !== undefined ? new Date() : undefined;
    const [saved] = await tx.insert(universePreferences).values({ userId, universeId, ...values, lastOpenedAt })
      .onConflictDoUpdate({
        target: [universePreferences.userId, universePreferences.universeId],
        set: {
          ...values, lastOpenedAt,
          // Changing episode resets its cursor, visiting another panel in the same episode preserves it.
          ...(values.lastStoryId !== undefined && {
            playheadMs: values.playheadMs ?? sql`case when ${universePreferences.lastStoryId} = excluded.last_story_id
              then ${universePreferences.playheadMs} else 0 end`,
            selectedClipId: values.selectedClipId !== undefined ? values.selectedClipId
              : sql`case when ${universePreferences.lastStoryId} = excluded.last_story_id
                  then ${universePreferences.selectedClipId} else null end`,
          }),
        },
      }).returning();
    return saved;
  });
}

const projectUpdatedAt = sql<Date>`greatest(${universes.updatedAt},
  (select max(s.updated_at) from stories s where s.universe_id = ${universes.id} and s.deleted_at is null),
  (select max(a.ready_at) from stored_images a where a.universe_id = ${universes.id}),
  (select max(t.updated_at) from story_timelines t inner join stories s on t.story_id = s.id
    where s.universe_id = ${universes.id} and s.deleted_at is null),
  (select max(cv.created_at) from character_versions cv join characters c on c.id = cv.character_id
    where c.universe_id = ${universes.id}),
  (select max(wv.created_at) from world_record_versions wv join world_records w on w.id = wv.record_id
    where w.universe_id = ${universes.id}))`;

function projectSummary(userId: string) {
  // Select a cover only through a ready, unarchived image belonging to this project.
  // Explicit covers take precedence over approved images and recent uploads.
  return getDatabase().select({
    id: universes.id, name: universes.name, genre: universes.genre, description: universes.description,
    archivedAt: universes.archivedAt, deletedAt: universes.deletedAt, createdAt: universes.createdAt,
    owned: sql<boolean>`${universes.ownerUserId} = ${userId}`,
    directMember: sql<boolean>`exists (select 1 from universe_members um where um.universe_id = ${universes.id} and um.user_id = ${userId})`,
    folderId: universePreferences.folderId, favorite: universePreferences.favorite,
    lastMode: universePreferences.lastMode, lastOpenedAt: universePreferences.lastOpenedAt,
    playheadMs: universePreferences.playheadMs, lastStoryId: stories.id, lastStoryName: stories.title,
    updatedAt: projectUpdatedAt.mapWith(universes.updatedAt),
    coverAssetId: sql<string | null>`(select a.id from stored_images a
      where a.universe_id = ${universes.id} and a.owner_user_id = ${universes.ownerUserId}
      and a.asset_type = 'image' and a.ready_at is not null and a.archived_at is null
      order by (a.id = ${universes.coverAssetId}) desc nulls last, (a.approved_at is not null) desc, a.created_at desc, a.id limit 1)`,
    characterCount: sql<number>`(select count(*)::int from characters c where c.universe_id = ${universes.id})`,
    locationCount: sql<number>`(select count(*)::int from locations l where l.universe_id = ${universes.id})`,
    assetCount: sql<number>`(select count(*)::int from stored_images a where a.universe_id = ${universes.id}
      and a.ready_at is not null and a.archived_at is null)`,
    storyCount: sql<number>`(select count(*)::int from stories s where s.universe_id = ${universes.id} and s.deleted_at is null)`,
    shots: sql<{ total: number; approved: number }>`(select json_build_object('total', count(*),
      'approved', count(*) filter (where shot.production->>'status' = 'approved')) from shots shot
      join scenes scene on shot.scene_id = scene.id join stories s on scene.story_id = s.id
      where s.universe_id = ${universes.id} and shot.deleted_at is null and scene.deleted_at is null and s.deleted_at is null)`,
  }).from(universes).leftJoin(universePreferences, preferenceJoin(userId))
    .leftJoin(stories, and(eq(stories.id, universePreferences.lastStoryId),
      eq(stories.universeId, universes.id), isNull(stories.deletedAt)));
}

function projectHubWhere(userId: string, query: ProjectHubQuery, view: ProjectHubView) {
  const accessible = universeAccessCondition(userId);
  const active = and(accessible, isNull(universes.deletedAt), isNull(universes.archivedAt));
  const visible = view === "favorites" ? and(active, eq(universePreferences.favorite, true))
    : view === "shared" ? and(active, sql`${universes.ownerUserId} <> ${userId}`)
      : view === "archived" ? and(accessible, isNull(universes.deletedAt), isNotNull(universes.archivedAt))
        : active;
  const term = query.q.replace(/[\\%_]/g, "\\$&");
  return and(visible, query.folder ? eq(universePreferences.folderId, query.folder) : undefined, query.q ? or(
    ilike(universes.name, `%${term}%`), ilike(universes.description, `%${term}%`),
    ilike(universes.genre, `%${term}%`), ilike(stories.title, `%${term}%`),
  ) : undefined);
}

async function countProjectView(userId: string, where: ReturnType<typeof and>) {
  const [result] = await getDatabase().select({ value: count() }).from(universes)
    .leftJoin(universePreferences, preferenceJoin(userId)).where(where);
  return result?.value ?? 0;
}

export async function getStudioSidebarData(userId: string) {
  const db = getDatabase();
  const accessible = universeAccessCondition(userId);
  const active = and(accessible, isNull(universes.deletedAt), isNull(universes.archivedAt));
  const [folders, all, favorites, shared, archived, [personalTemplates], [globalTemplates]] = await Promise.all([
    db.select(folderFields).from(projectFolders)
      .where(eq(projectFolders.userId, userId)).orderBy(asc(projectFolders.name)),
    countProjectView(userId, active),
    countProjectView(userId, and(active, eq(universePreferences.favorite, true))),
    countProjectView(userId, and(active, sql`${universes.ownerUserId} <> ${userId}`)),
    countProjectView(userId, and(accessible, isNull(universes.deletedAt), isNotNull(universes.archivedAt))),
    db.select({ value: count() }).from(projectTemplates)
      .where(and(eq(projectTemplates.scope, "personal"), eq(projectTemplates.ownerUserId, userId))),
    db.select({ value: count() }).from(projectTemplates)
      .where(and(eq(projectTemplates.scope, "global"), eq(projectTemplates.published, true))),
  ]);
  return {
    folders,
    counts: {
      all,
      favorites,
      shared,
      archived,
      templates: (personalTemplates?.value ?? 0) + (globalTemplates?.value ?? 0) + 2,
    },
  };
}

export type StudioSidebarData = Awaited<ReturnType<typeof getStudioSidebarData>>;

export async function getProjectHubPage(userId: string, query: ProjectHubQuery, view: ProjectHubView) {
  const db = getDatabase();
  const accessible = universeAccessCondition(userId);
  const active = and(accessible, isNull(universes.deletedAt), isNull(universes.archivedAt));
  const foldersPromise = db.select(folderFields).from(projectFolders)
    .where(eq(projectFolders.userId, userId)).orderBy(asc(projectFolders.name));
  const countsPromise = Promise.all([
    countProjectView(userId, active),
    countProjectView(userId, and(active, eq(universePreferences.favorite, true))),
    countProjectView(userId, and(active, sql`${universes.ownerUserId} <> ${userId}`)),
    countProjectView(userId, and(accessible, isNull(universes.deletedAt), isNotNull(universes.archivedAt))),
  ]);
  const where = projectHubWhere(userId, query, view);
  const totalPromise = db.select({ value: count() }).from(universes)
    .leftJoin(universePreferences, preferenceJoin(userId))
    .leftJoin(stories, and(eq(stories.id, universePreferences.lastStoryId),
      eq(stories.universeId, universes.id), isNull(stories.deletedAt))).where(where);
  const resumePromise = projectSummary(userId).where(and(active, isNotNull(universePreferences.lastOpenedAt)))
    .orderBy(desc(universePreferences.lastOpenedAt), desc(universes.id)).limit(1);
  const [folders, counts, [{ value: total }], [resume]] = await Promise.all([
    foldersPromise, countsPromise, totalPromise, resumePromise,
  ]);

  const totalPages = Math.max(1, Math.ceil(total / query.limit));
  const useCursor = Boolean(query.cursor && !query.page);
  const currentPage = useCursor ? 1 : Math.min(Math.max(1, query.page ?? 1), totalPages);
  const offset = useCursor ? 0 : (currentPage - 1) * query.limit;

  let cursorWhere = undefined;
  if (useCursor && query.cursor) {
    const [anchor] = await projectSummary(userId).where(and(where, eq(universes.id, query.cursor))).limit(1);
    if (anchor) {
      if (query.sort === "byName") {
        cursorWhere = or(gt(universes.name, anchor.name), and(eq(universes.name, anchor.name), gt(universes.id, anchor.id)));
      } else if (query.sort === "newest") {
        cursorWhere = or(lt(universes.createdAt, anchor.createdAt), and(eq(universes.createdAt, anchor.createdAt), lt(universes.id, anchor.id)));
      } else if (query.sort === "last") {
        const key = sql<Date>`coalesce(${universePreferences.lastOpenedAt}, 'epoch'::timestamptz)`;
        const value = anchor.lastOpenedAt ?? new Date(0);
        cursorWhere = or(lt(key, value), and(eq(key, value), lt(universes.id, anchor.id)));
      } else {
        cursorWhere = or(lt(projectUpdatedAt, anchor.updatedAt), and(eq(projectUpdatedAt, anchor.updatedAt), lt(universes.id, anchor.id)));
      }
    }
  }
  const lastOpenedSort = sql<Date>`coalesce(${universePreferences.lastOpenedAt}, 'epoch'::timestamptz)`;
  const ordered = projectSummary(userId).where(and(where, cursorWhere));
  const sorted = query.sort === "byName"
    ? ordered.orderBy(asc(universes.name), asc(universes.id))
    : query.sort === "newest" ? ordered.orderBy(desc(universes.createdAt), desc(universes.id))
      : query.sort === "last" ? ordered.orderBy(desc(lastOpenedSort), desc(universes.id))
        : ordered.orderBy(desc(projectUpdatedAt), desc(universes.id));
  const rows = await sorted.limit(query.limit + 1).offset(offset);
  const projects = rows.slice(0, query.limit);
  const [all, favorites, shared, archived] = counts;
  return {
    folders, projects, resume: resume ?? null, total,
    page: currentPage, totalPages, limit: query.limit,
    counts: { all, favorites, shared, archived },
    nextCursor: rows.length > query.limit ? projects.at(-1)?.id ?? null : null,
  };
}

export async function getProjectHub(userId: string) {
  const [folders, projects] = await Promise.all([
    getDatabase().select(folderFields).from(projectFolders)
      .where(eq(projectFolders.userId, userId)).orderBy(asc(projectFolders.name)),
    projectSummary(userId).where(and(isNull(universes.deletedAt), universeAccessCondition(userId)))
      .orderBy(asc(universes.name)),
  ]);
  return { folders, projects };
}

export type ProjectHubData = Awaited<ReturnType<typeof getProjectHub>>;
export type ProjectHubPageData = Awaited<ReturnType<typeof getProjectHubPage>>;
export type ProjectSummary = ProjectHubData["projects"][number];

export async function getProjectSummary(userId: string, universeId: string) {
  const [project] = await projectSummary(userId).where(and(eq(universes.id, universeId),
    isNull(universes.deletedAt), universeAccessCondition(userId)));
  if (!project) throw missing();
  return project;
}
