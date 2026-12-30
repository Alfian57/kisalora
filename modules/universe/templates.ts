import "server-only";
import { randomUUID } from "node:crypto";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { auditLogs, communityTemplateListings, communityTemplateUnlocks, projectTemplates, universes, user } from "@/db/schema";
import { ApiError } from "@/lib/http";
import { cachedRead, invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { copyUniverseAssetToTemplate, removeTemplateStorage } from "@/modules/asset/storage";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import { detectVerdantSnapshotSignature } from "@/modules/template-library/origin-guard";
import { enforceAccountCapacity, readEffectivePlan } from "@/modules/plans/entitlements";
import {
  type AdminCreateTemplateInput,
  type AdminUpdateTemplateInput,
  type SaveTemplateInput,
  type TemplateOrigin,
  type TemplateSummary,
  type UpdateTemplateInput,
} from "./template-contracts";
import { buildCustomStarterSnapshot, captureUniverseSnapshot } from "./templates-snapshot";

const MAX_PERSONAL_TEMPLATES = 20;

const summaryFields = {
  id: projectTemplates.id,
  scope: projectTemplates.scope,
  sourceTemplateOrigin: projectTemplates.sourceTemplateOrigin,
  name: projectTemplates.name,
  description: projectTemplates.description,
  genre: projectTemplates.genre,
  projectLanguage: projectTemplates.projectLanguage,
  category: projectTemplates.category,
  published: projectTemplates.published,
  stats: projectTemplates.stats,
  revision: projectTemplates.revision,
  createdAt: projectTemplates.createdAt,
  updatedAt: projectTemplates.updatedAt,
};

function toSummary(row: {
  id: string;
  scope: "personal" | "global";
  sourceTemplateOrigin: TemplateOrigin;
  name: string;
  description: string;
  genre: string;
  projectLanguage: string;
  category: TemplateSummary["category"];
  published: boolean;
  stats: TemplateSummary["stats"];
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}): TemplateSummary {
  return {
    id: row.id,
    scope: row.scope,
    sourceTemplateOrigin: row.sourceTemplateOrigin,
    name: row.name,
    description: row.description,
    genre: row.genre,
    projectLanguage: row.projectLanguage,
    category: row.category,
    published: row.published,
    stats: row.stats,
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const missing = () => new ApiError(404, "NOT_FOUND", "errors.notFound");
const conflict = () => new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");

async function listCachedGlobalTemplates(): Promise<TemplateSummary[]> {
  return cachedRead({
    namespace: "templates",
    key: "global-published",
    tags: [CacheTag.globalTemplates],
    ttlSeconds: 1_800,
    staleSeconds: 600,
    l1TtlSeconds: 15,
    loader: async () => {
      const rows = await getDatabase()
        .select(summaryFields)
        .from(projectTemplates)
        .where(and(eq(projectTemplates.scope, "global"), eq(projectTemplates.published, true)))
        .orderBy(desc(projectTemplates.updatedAt), desc(projectTemplates.id));
      return rows.map(toSummary);
    },
  });
}

export async function listAvailableTemplates(userId: string) {
  const db = getDatabase();
  const [personalRows, purchasedRows, globalTemplates] = await Promise.all([
    db.select(summaryFields).from(projectTemplates)
      .where(and(eq(projectTemplates.scope, "personal"), eq(projectTemplates.ownerUserId, userId)))
      .orderBy(desc(projectTemplates.updatedAt), desc(projectTemplates.id)),
    db.select(summaryFields)
      .from(communityTemplateUnlocks)
      .innerJoin(communityTemplateListings, eq(communityTemplateListings.id, communityTemplateUnlocks.listingId))
      .innerJoin(projectTemplates, eq(projectTemplates.id, communityTemplateListings.templateId))
      .where(eq(communityTemplateUnlocks.memberUserId, userId))
      .orderBy(desc(communityTemplateUnlocks.createdAt)),
    listCachedGlobalTemplates(),
  ]);
  const seen = new Set(personalRows.map((r) => r.id));
  const combinedPersonal = [...personalRows, ...purchasedRows.filter((r) => !seen.has(r.id))];
  return {
    personal: combinedPersonal.map((row) => ({ ...toSummary(row), canEdit: seen.has(row.id) })),
    global: globalTemplates,
  };
}

export async function saveUniverseAsTemplate(ownerId: string, input: SaveTemplateInput): Promise<TemplateSummary> {
  const templateId = randomUUID();
  let copiedMedia = false;

  try {
    return await getDatabase().transaction(async (tx) => {
      await lockVerifiedOwner(tx, ownerId);

      const [project] = await tx.select({
        id: universes.id,
        ownerUserId: universes.ownerUserId,
        sourceTemplateOrigin: universes.sourceTemplateOrigin,
        sourceTemplateId: universes.sourceTemplateId,
      })
        .from(universes)
        .where(and(
          eq(universes.id, input.universeId),
          eq(universes.ownerUserId, ownerId),
          isNull(universes.deletedAt),
        ))
        .for("share");
      if (!project) throw missing();

      const [{ used }] = await tx.select({ used: count() }).from(projectTemplates)
        .where(and(eq(projectTemplates.scope, "personal"), eq(projectTemplates.ownerUserId, ownerId)));
      if (used >= MAX_PERSONAL_TEMPLATES) {
        throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
      }

      const captured = await captureUniverseSnapshot(tx, input.universeId, input.includeMedia);
      if (!captured) throw missing();

      if (captured.mediaToCopy.length > 0) {
        const { limits } = await readEffectivePlan(tx, ownerId, new Date());
        await enforceAccountCapacity(tx, ownerId, limits);
      }

      for (const media of captured.mediaToCopy) {
        copiedMedia = true;
        await copyUniverseAssetToTemplate(ownerId, input.universeId, templateId, media.assetType, media.id);
      }

      const derivedOrigin: TemplateOrigin =
        project.sourceTemplateOrigin !== "original"
          ? project.sourceTemplateOrigin
          : detectVerdantSnapshotSignature(captured.snapshot)
            ? "verdant"
            : "original";

      const [created] = await tx.insert(projectTemplates).values({
        id: templateId,
        ownerUserId: ownerId,
        scope: "personal",
        sourceTemplateOrigin: derivedOrigin,
        sourceTemplateId: project.sourceTemplateId,
        name: input.name,
        description: input.description || captured.defaultDescription,
        genre: input.genre || captured.defaultGenre,
        projectLanguage: captured.projectLanguage,
        category: input.category,
        published: true,
        snapshot: captured.snapshot,
        stats: captured.stats,
      }).returning(summaryFields);

      return toSummary(created);
    });
  } catch (error) {
    if (copiedMedia) await removeTemplateStorage(templateId).catch(() => undefined);
    throw error;
  }
}

export async function updatePersonalTemplate(
  ownerId: string,
  templateId: string,
  input: UpdateTemplateInput,
): Promise<TemplateSummary> {
  const { revision, ...changes } = input;
  return getDatabase().transaction(async (tx) => {
    const [existing] = await tx.select({ revision: projectTemplates.revision })
      .from(projectTemplates)
      .where(and(
        eq(projectTemplates.id, templateId),
        eq(projectTemplates.scope, "personal"),
        eq(projectTemplates.ownerUserId, ownerId),
      ))
      .for("update");
    if (!existing) throw missing();
    if (existing.revision !== revision) throw conflict();

    const [updated] = await tx.update(projectTemplates).set({
      ...changes,
      revision: revision + 1,
      updatedAt: new Date(),
    }).where(eq(projectTemplates.id, templateId)).returning(summaryFields);
    return toSummary(updated);
  });
}

export async function deletePersonalTemplate(ownerId: string, templateId: string) {
  const db = getDatabase();
  const deletedId = await db.transaction(async (tx) => {
    // Verify ownership & lock template row first (no 409-vs-404 info leak to non-owners)
    const [tpl] = await tx
      .select({ id: projectTemplates.id })
      .from(projectTemplates)
      .where(and(
        eq(projectTemplates.id, templateId),
        eq(projectTemplates.scope, "personal"),
        eq(projectTemplates.ownerUserId, ownerId),
      ))
      .for("update");
    if (!tpl) throw missing();

    // Lock any templateLibrary listings pointing at this template to serialize against concurrent purchases
    const listings = await tx
      .select({ id: communityTemplateListings.id })
      .from(communityTemplateListings)
      .where(eq(communityTemplateListings.templateId, templateId))
      .for("update");

    const [{ unlockCount }] = await tx
      .select({ unlockCount: count() })
      .from(communityTemplateUnlocks)
      .innerJoin(communityTemplateListings, eq(communityTemplateListings.id, communityTemplateUnlocks.listingId))
      .where(eq(communityTemplateListings.templateId, templateId));
    if (Number(unlockCount) > 0) {
      throw new ApiError(409, "TEMPLATE_HAS_COMMUNITY_UNLOCKS", "errors.conflict");
    }

    await tx.delete(projectTemplates).where(eq(projectTemplates.id, templateId));
    return { id: tpl.id, hadListing: listings.length > 0 };
  });
  await removeTemplateStorage(deletedId.id).catch(() => undefined);
  if (deletedId.hadListing) {
    await invalidateCacheTags([CacheTag.templateLibrary], { revalidateNext: true }).catch(() => undefined);
  }
  return { id: deletedId.id, deleted: true as const };
}

export async function listAdminTemplates() {
  const rows = await getDatabase().select(summaryFields).from(projectTemplates)
    .where(eq(projectTemplates.scope, "global"))
    .orderBy(desc(projectTemplates.updatedAt), desc(projectTemplates.id));
  return rows.map(toSummary);
}

export async function listAdminSourceUniverses() {
  const rows = await getDatabase()
    .select({
      id: universes.id,
      name: universes.name,
      genre: universes.genre,
      ownerName: user.name,
      ownerEmail: user.email,
    })
    .from(universes)
    .innerJoin(user, eq(universes.ownerUserId, user.id))
    .where(isNull(universes.deletedAt))
    .orderBy(desc(universes.updatedAt))
    .limit(50);
  return rows;
}

export async function createGlobalTemplate(
  adminId: string,
  input: AdminCreateTemplateInput,
): Promise<TemplateSummary> {
  const templateId = randomUUID();
  let copiedMedia = false;

  try {
    return await getDatabase().transaction(async (tx) => {
      let snapshot;
      let stats;
      let projectLanguage = "en";
      let genre = input.genre;
      let description = input.description;

      if (input.source === "universe") {
        const [project] = await tx.select({ id: universes.id, ownerUserId: universes.ownerUserId })
          .from(universes)
          .where(and(eq(universes.id, input.universeId), isNull(universes.deletedAt)))
          .for("share");
        if (!project) throw missing();

        const captured = await captureUniverseSnapshot(tx, input.universeId, input.includeMedia);
        if (!captured) throw missing();
        for (const media of captured.mediaToCopy) {
          await copyUniverseAssetToTemplate(project.ownerUserId, input.universeId, templateId, media.assetType, media.id);
          copiedMedia = true;
        }
        snapshot = captured.snapshot;
        stats = captured.stats;
        projectLanguage = captured.projectLanguage;
        genre = genre || captured.defaultGenre;
        description = description || captured.defaultDescription;
      } else {
        const built = buildCustomStarterSnapshot(input);
        snapshot = built.snapshot;
        stats = built.stats;
        projectLanguage = input.projectLanguage;
      }

      const [created] = await tx.insert(projectTemplates).values({
        id: templateId,
        ownerUserId: null,
        scope: "global",
        name: input.name,
        description,
        genre,
        projectLanguage,
        category: input.category,
        published: input.published,
        snapshot,
        stats,
      }).returning(summaryFields);

      await tx.insert(auditLogs).values({
        actorUserId: adminId,
        action: "template.global.created",
        entityType: "project_template",
        entityId: created.id,
        details: {
          name: created.name,
          category: created.category,
          published: created.published,
          source: input.source,
        },
      });

      return toSummary(created);
    }).then(async (summary) => {
      await invalidateCacheTags([CacheTag.globalTemplates]);
      return summary;
    });
  } catch (error) {
    if (copiedMedia) await removeTemplateStorage(templateId).catch(() => undefined);
    throw error;
  }
}

export async function updateGlobalTemplate(
  adminId: string,
  templateId: string,
  input: AdminUpdateTemplateInput,
): Promise<TemplateSummary> {
  const { revision, ...changes } = input;
  const updated = await getDatabase().transaction(async (tx) => {
    const [existing] = await tx.select({ revision: projectTemplates.revision })
      .from(projectTemplates)
      .where(and(eq(projectTemplates.id, templateId), eq(projectTemplates.scope, "global")))
      .for("update");
    if (!existing) throw missing();
    if (existing.revision !== revision) throw conflict();

    const [row] = await tx.update(projectTemplates).set({
      ...changes,
      revision: revision + 1,
      updatedAt: new Date(),
    }).where(eq(projectTemplates.id, templateId)).returning(summaryFields);

    await tx.insert(auditLogs).values({
      actorUserId: adminId,
      action: "template.global.updated",
      entityType: "project_template",
      entityId: row.id,
      details: { name: row.name, published: row.published, revision: row.revision },
    });

    return toSummary(row);
  });
  await invalidateCacheTags([CacheTag.globalTemplates]);
  return updated;
}

export async function deleteGlobalTemplate(adminId: string, templateId: string) {
  const deleted = await getDatabase().transaction(async (tx) => {
    const [row] = await tx.delete(projectTemplates)
      .where(and(eq(projectTemplates.id, templateId), eq(projectTemplates.scope, "global")))
      .returning({ id: projectTemplates.id, name: projectTemplates.name });
    if (!row) throw missing();

    await tx.insert(auditLogs).values({
      actorUserId: adminId,
      action: "template.global.deleted",
      entityType: "project_template",
      entityId: row.id,
      details: { name: row.name },
    });
    return row;
  });

  await removeTemplateStorage(templateId).catch(() => undefined);
  await invalidateCacheTags([CacheTag.globalTemplates]);
  return { id: deleted.id, deleted: true as const };
}
