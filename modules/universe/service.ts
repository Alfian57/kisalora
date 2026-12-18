import "server-only";
import { and, count, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { universes, user } from "@/db/schema";
import { ApiError } from "@/lib/http";
import type { PlanLimits } from "@/modules/plans/catalog";
import { enforceAccountCapacity, enforceCount, readEffectivePlan, type Transaction } from "@/modules/plans/entitlements";
import type { universeInput, universeListQuery, universeUpdate } from "./schemas";
import { seedVerdant } from "./verdant";
import { lockVerifiedOwner } from "@/modules/credit/ledger";

const fields = {
  id: universes.id,
  name: universes.name,
  description: universes.description,
  genre: universes.genre,
  projectLanguage: universes.projectLanguage,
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

export async function listUniverses(
  ownerId: string, query: z.infer<typeof universeListQuery>, view: "current" | "trash" = "current",
) {
  const db = getDatabase();
  const rows = await db.select(fields).from(universes).where(and(
    eq(universes.ownerUserId, ownerId),
    view === "trash" ? isNotNull(universes.deletedAt) : isNull(universes.deletedAt),
    query.cursor
      ? sql`(${universes.createdAt}, ${universes.id}) < (
          SELECT created_at, id FROM universes WHERE owner_user_id = ${ownerId} AND id = ${query.cursor}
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
    .where(and(owned(ownerId, id), isNull(universes.deletedAt))).limit(1);
  if (!entry) {
    throw missing();
  }
  return entry;
}

export async function createUniverse(ownerId: string, input: z.infer<typeof universeInput>) {
  return getDatabase().transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update");
    const { limits } = await readEffectivePlan(tx, ownerId);
    await enforceAccountCapacity(tx, ownerId, limits);
    const [{ used }] = await tx.select({ used: count() }).from(universes)
      .where(eq(universes.ownerUserId, ownerId));
    enforceCount(used, limits.universes);
    const { template, ...details } = input;
    const [entry] = await tx.insert(universes).values({ ...details, ownerUserId: ownerId }).returning(fields);
    if (template === "verdant") {
      await seedVerdant(tx, entry.id, entry.projectLanguage, limits);
    }
    return entry;
  });
}

export async function editUniverseContent<T>(
  ownerId: string,
  id: string,
  edit: (tx: Transaction, limits: PlanLimits) => Promise<T>,
  addsContent = false,
) {
  return getDatabase().transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [universe] = await tx.select({ id: universes.id }).from(universes).where(and(
      owned(ownerId, id), isNull(universes.deletedAt), isNull(universes.archivedAt),
    )).for("update");
    if (!universe) {
      throw missing();
    }
    const { limits } = await readEffectivePlan(tx, ownerId);
    if (addsContent) await enforceAccountCapacity(tx, ownerId, limits);
    return edit(tx, limits);
  });
}

export async function updateUniverse(ownerId: string, id: string, input: z.infer<typeof universeUpdate>) {
  const { revision, ...changes } = input;
  const [entry] = await getDatabase().update(universes).set({
    ...changes, updatedAt: new Date(), revision: sql`${universes.revision} + 1`,
  }).where(and(
    owned(ownerId, id), isNull(universes.deletedAt), isNull(universes.archivedAt), eq(universes.revision, revision),
  ))
    .returning(fields);
  if (!entry) {
    await getUniverse(ownerId, id);
    throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
  }
  return entry;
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
