import "server-only";
import { rm } from "node:fs/promises";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { projectFolders, storedImages, universeMembers, universePreferences, universes, user } from "@/db/schema";
import { ApiError } from "@/lib/http";
import type { PlanLimits } from "@/modules/plans/catalog";
import { enforceAccountCapacity, enforceCount, readEffectivePlan, type Transaction } from "@/modules/plans/entitlements";
import type { universeInput, universeListQuery, universeUpdate } from "./schemas";
import { seedVerdant } from "./verdant";
import { lockVerifiedOwner } from "@/modules/credit/ledger";

const fields = {
  id: universes.id,
  ownerUserId: universes.ownerUserId,
  name: universes.name,
  description: universes.description,
  genre: universes.genre,
  projectLanguage: universes.projectLanguage,
  coverAssetId: universes.coverAssetId,
  revision: universes.revision,
  archivedAt: universes.archivedAt,
  deletedAt: universes.deletedAt,
  createdAt: universes.createdAt,
  updatedAt: universes.updatedAt,
};

export function universeAccessCondition(userId: string) {
  return or(
    eq(universes.ownerUserId, userId),
    sql`EXISTS (SELECT 1 FROM universe_members members WHERE members.universe_id = ${universes.id} AND members.user_id = ${userId})`,
  );
}

function owned(ownerId: string, id: string) {
  return and(eq(universes.ownerUserId, ownerId), eq(universes.id, id));
}

function missing() {
  return new ApiError(404, "NOT_FOUND", "errors.notFound");
}

export async function listUniverses(
  ownerId: string, query: z.infer<typeof universeListQuery>, view: "current" | "trash" = "current",
) {
  const db = getDatabase();
  const rows = await db.select(fields).from(universes).where(and(
    view === "trash" ? eq(universes.ownerUserId, ownerId) : universeAccessCondition(ownerId),
    view === "trash" ? isNotNull(universes.deletedAt) : isNull(universes.deletedAt),
    query.cursor
      ? sql`(${universes.createdAt}, ${universes.id}) < (
          SELECT created_at, id FROM universes WHERE id = ${query.cursor} AND (
            owner_user_id = ${ownerId} OR EXISTS (
              SELECT 1 FROM universe_members members WHERE members.universe_id = universes.id AND members.user_id = ${ownerId}
            )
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
  const [membership] = await getDatabase().select({ role: universeMembers.role }).from(universeMembers).where(and(
    eq(universeMembers.universeId, id), eq(universeMembers.userId, actorId),
  )).limit(1);
  if (!membership) throw missing();
  return membership.role;
}

export async function createUniverse(ownerId: string, input: z.infer<typeof universeInput>) {
  const written: string[] = [];
  try {
    return await getDatabase().transaction(async (tx) => {
      await lockVerifiedOwner(tx, ownerId);
      const { limits } = await readEffectivePlan(tx, ownerId);
      await enforceAccountCapacity(tx, ownerId, limits);
      const [{ used }] = await tx.select({ used: count() }).from(universes)
        .where(eq(universes.ownerUserId, ownerId));
      enforceCount(used, limits.universes);
      const { template, folderId, ...details } = input;
      if (folderId) {
        const [folder] = await tx.select({ id: projectFolders.id }).from(projectFolders)
          .where(and(eq(projectFolders.id, folderId), eq(projectFolders.userId, ownerId))).for("key share");
        if (!folder) throw missing();
      }
      const [entry] = await tx.insert(universes).values({ ...details, ownerUserId: ownerId }).returning(fields);
      if (folderId) await tx.insert(universePreferences).values({ userId: ownerId, universeId: entry.id, folderId });
      if (template === "blank") return entry;
      const coverAssetId = await seedVerdant(tx, ownerId, entry.id, entry.projectLanguage, limits, written);
      await tx.update(universes).set({ coverAssetId }).where(eq(universes.id, entry.id));
      return { ...entry, coverAssetId };
    });
  } catch (error) {
    await Promise.allSettled(written.map((path) => rm(path, { force: true })));
    throw error;
  }
}

export async function editUniverseContent<T>(
  ownerId: string,
  id: string,
  edit: (tx: Transaction, limits: PlanLimits, projectOwnerId: string) => Promise<T>,
  addsContent = false,
) {
  return getDatabase().transaction(async (tx) => {
    const writable = and(
      eq(universes.id, id), isNull(universes.deletedAt), isNull(universes.archivedAt),
      or(eq(universes.ownerUserId, ownerId), sql`EXISTS (
        SELECT 1 FROM universe_members members WHERE members.universe_id = ${universes.id}
          AND members.user_id = ${ownerId} AND members.role = 'editor'
      )`),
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
}

export async function updateUniverse(ownerId: string, id: string, input: z.infer<typeof universeUpdate>) {
  const { revision, ...changes } = input;
  return getDatabase().transaction(async (tx) => {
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
    const [entry] = await tx.update(universes).set({
      ...changes, updatedAt: new Date(), revision: revision + 1,
    }).where(owned(ownerId, id)).returning(fields);
    return entry;
  });
}

export async function setUniverseState(ownerId: string, id: string, state: "archive" | "restore" | "delete") {
  const now = new Date();
  const changes = {
    archive: { archivedAt: sql`coalesce(${universes.archivedAt}, ${now.toISOString()}::timestamptz)` },
    restore: { archivedAt: null, deletedAt: null },
    delete: { deletedAt: sql`coalesce(${universes.deletedAt}, ${now.toISOString()}::timestamptz)` },
  };
  const [entry] = await getDatabase().update(universes).set({
    ...changes[state], updatedAt: now, revision: sql`${universes.revision} + 1`,
  })
    .where(and(owned(ownerId, id), state === "archive" ? isNull(universes.deletedAt) : undefined))
    .returning(fields);
  if (!entry) {
    throw missing();
  }
  return entry;
}

export async function listOwnedProjectLabels(ownerId: string, ids: string[]) {
  if (!ids.length) return [];
  return getDatabase().select({ id: universes.id, name: universes.name, archivedAt: universes.archivedAt })
    .from(universes).where(and(eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt), inArray(universes.id, ids)));
}
