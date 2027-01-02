import "server-only";
import { and, asc, count, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  auditLogs,
  creatorProfiles,
  communityTemplateListings,
  communityTemplateUnlocks,
  projectTemplates,
  user,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getActiveAccountBan, notActivelyBanned } from "@/modules/account/moderation";
import { cachedRead, invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag, hashCachePart } from "@/lib/cache/tags";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import {
  detectDerivedTemplateOrigin,
  extractTemplatePreview,
  isRestrictedTemplateOrigin,
  type TemplateLibraryTemplatePreview,
} from "./origin-guard";

export type { TemplateLibraryTemplatePreview };

export const createListingInput = z.strictObject({
  templateId: z.uuid(),
  title: z.string().trim().min(3).max(120),
  summary: z.string().trim().max(1000).default(""),
  category: z.string().trim().min(2).max(48).default("general"),

});

export const updateListingInput = z.strictObject({
  title: z.string().trim().min(3).max(120).optional(),
  summary: z.string().trim().max(1000).optional(),
  category: z.string().trim().min(2).max(48).optional(),

  status: z.enum(["UNPUBLISHED", "PENDING_REVIEW"]).optional(),
});

export const moderateListingInput = z.strictObject({
  decision: z.enum(["approve", "reject", "unpublish"]),
  note: z.string().trim().max(500).optional(),
});

function toSlug(title: string): string {
  const base = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 56)
    .replace(/-+$/, "");
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${base || "pack"}-${suffix}`;
}

export async function listTemplateLibraryListings(
  filters?: { category?: string; genre?: string; q?: string; page?: number; listingId?: string },
  viewerId?: string | null,
) {
  const db = getDatabase();
  const qTerm = filters?.q?.trim();
  const pattern = qTerm ? `%${qTerm.replace(/[\\%_]/g, "\\$&")}%` : null;

  const rows = await db
    .select({
      id: communityTemplateListings.id,
      slug: communityTemplateListings.slug,
      templateId: communityTemplateListings.templateId,
      creatorUserId: communityTemplateListings.creatorUserId,
      creatorName: sql<string>`coalesce(${creatorProfiles.displayName}, ${user.name})`,
      title: communityTemplateListings.title,
      summary: communityTemplateListings.summary,
      category: communityTemplateListings.category,
      genre: communityTemplateListings.genre,

      unlockCount: communityTemplateListings.unlockCount,
      stats: projectTemplates.stats,
      createdAt: communityTemplateListings.createdAt,
    })
    .from(communityTemplateListings)
    .innerJoin(projectTemplates, eq(projectTemplates.id, communityTemplateListings.templateId))
    .innerJoin(user, eq(user.id, communityTemplateListings.creatorUserId))
    .leftJoin(creatorProfiles, eq(creatorProfiles.ownerUserId, communityTemplateListings.creatorUserId))
    .where(
      and(
        eq(communityTemplateListings.status, "APPROVED"),
        isNull(user.deletedAt),
        notActivelyBanned(communityTemplateListings.creatorUserId),
        filters?.listingId ? eq(communityTemplateListings.id, filters.listingId) : undefined,
        filters?.category ? eq(communityTemplateListings.category, filters.category) : undefined,
        filters?.genre ? eq(communityTemplateListings.genre, filters.genre) : undefined,

        pattern ? or(ilike(communityTemplateListings.title, pattern), ilike(communityTemplateListings.summary, pattern)) : undefined,
      ),
    )
    .orderBy(desc(communityTemplateListings.unlockCount), desc(communityTemplateListings.createdAt), desc(communityTemplateListings.id))
    .limit(filters?.page === undefined ? 60 : 61)
    .offset((Math.max(1, filters?.page ?? 1) - 1) * 60);

  let unlockedIds = new Set<string>();
  if (viewerId && rows.length > 0) {
    const unlocks = await db
      .select({ listingId: communityTemplateUnlocks.listingId })
      .from(communityTemplateUnlocks)
      .where(eq(communityTemplateUnlocks.memberUserId, viewerId));
    unlockedIds = new Set(unlocks.map((p) => p.listingId));
  }

  return rows.map((row) => ({
    ...row,
    owned: Boolean(viewerId && (row.creatorUserId === viewerId || unlockedIds.has(row.id))),
  }));
}

type CachedTemplateLibraryListingRow = {
  id: string;
  slug: string;
  templateId: string;
  creatorUserId: string;
  creatorName: string;
  title: string;
  summary: string;
  category: string;
  genre: string;

  unlockCount: number;
  stats: typeof projectTemplates.$inferSelect.stats;
  createdAtIso: string;
};

type CachedTemplateLibraryPage = {
  items: CachedTemplateLibraryListingRow[];
  total: number;
  page: number;
  totalPages: number;
  limit: number;
};

export async function listTemplateLibraryListingsPage(
  filters?: { category?: string; genre?: string; q?: string; page?: number; limit?: number; listingId?: string },
  viewerId?: string | null,
) {
  const db = getDatabase();
  const limit = Math.min(Math.max(filters?.limit ?? 24, 1), 100);
  const qTerm = filters?.q?.trim();
  const requestedPage = Math.max(1, filters?.page ?? 1);
  const cacheKey = `page:${hashCachePart(
    JSON.stringify({
      category: filters?.category ?? null,
      genre: filters?.genre ?? null,
      q: qTerm ?? null,

      listingId: filters?.listingId ?? null,
      page: requestedPage,
      limit,
    }),
  )}`;

  const cached = await cachedRead<CachedTemplateLibraryPage>({
    namespace: "templateLibrary",
    key: cacheKey,
    tags: [CacheTag.templateLibrary],
    ttlSeconds: 120,
    staleSeconds: 45,
    l1TtlSeconds: 10,
    loader: async () => {
      const pattern = qTerm ? `%${qTerm.replace(/[\\%_]/g, "\\$&")}%` : null;
      const where = and(
        eq(communityTemplateListings.status, "APPROVED"),
        isNull(user.deletedAt),
        notActivelyBanned(communityTemplateListings.creatorUserId),
        filters?.listingId ? eq(communityTemplateListings.id, filters.listingId) : undefined,
        filters?.category ? eq(communityTemplateListings.category, filters.category) : undefined,
        filters?.genre ? eq(communityTemplateListings.genre, filters.genre) : undefined,

        pattern ? or(ilike(communityTemplateListings.title, pattern), ilike(communityTemplateListings.summary, pattern)) : undefined,
      );

      const [{ value: total = 0 } = { value: 0 }] = await db
        .select({ value: sql<number>`count(*)::int` })
        .from(communityTemplateListings)
        .innerJoin(projectTemplates, eq(projectTemplates.id, communityTemplateListings.templateId))
        .innerJoin(user, eq(user.id, communityTemplateListings.creatorUserId))
        .where(where);
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const currentPage = Math.min(requestedPage, totalPages);

      const rows = await db
        .select({
          id: communityTemplateListings.id,
          slug: communityTemplateListings.slug,
          templateId: communityTemplateListings.templateId,
          creatorUserId: communityTemplateListings.creatorUserId,
          creatorName: sql<string>`coalesce(${creatorProfiles.displayName}, ${user.name})`,
          title: communityTemplateListings.title,
          summary: communityTemplateListings.summary,
          category: communityTemplateListings.category,
          genre: communityTemplateListings.genre,

          unlockCount: communityTemplateListings.unlockCount,
          stats: projectTemplates.stats,
          createdAt: communityTemplateListings.createdAt,
        })
        .from(communityTemplateListings)
        .innerJoin(projectTemplates, eq(projectTemplates.id, communityTemplateListings.templateId))
        .innerJoin(user, eq(user.id, communityTemplateListings.creatorUserId))
        .leftJoin(creatorProfiles, eq(creatorProfiles.ownerUserId, communityTemplateListings.creatorUserId))
        .where(where)
        .orderBy(desc(communityTemplateListings.unlockCount), desc(communityTemplateListings.createdAt), desc(communityTemplateListings.id))
        .limit(limit)
        .offset((currentPage - 1) * limit);

      return {
        items: rows.map(({ createdAt, ...rest }) => ({
          ...rest,
          createdAtIso: createdAt.toISOString(),
        })),
        total,
        page: currentPage,
        totalPages,
        limit,
      };
    },
  });

  let unlockedIds = new Set<string>();
  if (viewerId && cached.items.length > 0) {
    const unlocks = await db
      .select({ listingId: communityTemplateUnlocks.listingId })
      .from(communityTemplateUnlocks)
      .where(eq(communityTemplateUnlocks.memberUserId, viewerId));
    unlockedIds = new Set(unlocks.map((p) => p.listingId));
  }

  return {
    items: cached.items.map(({ createdAtIso, ...row }) => ({
      ...row,
      createdAt: new Date(createdAtIso),
      owned: Boolean(viewerId && (row.creatorUserId === viewerId || unlockedIds.has(row.id))),
    })),
    total: cached.total,
    page: cached.page,
    totalPages: cached.totalPages,
    limit: cached.limit,
  };
}

export async function listUserTemplateLibraryData(ownerId: string) {
  const db = getDatabase();
  const [myListings, myUnlocks, personalTemplates] = await Promise.all([
    db
      .select()
      .from(communityTemplateListings)
      .where(eq(communityTemplateListings.creatorUserId, ownerId))
      .orderBy(desc(communityTemplateListings.createdAt)),
    db
      .select({
        unlockId: communityTemplateUnlocks.id,
        listingId: communityTemplateListings.id,
        templateId: communityTemplateListings.templateId,
        title: communityTemplateListings.title,

        unlockedAt: communityTemplateUnlocks.createdAt,
      })
      .from(communityTemplateUnlocks)
      .innerJoin(communityTemplateListings, eq(communityTemplateListings.id, communityTemplateUnlocks.listingId))
      .where(eq(communityTemplateUnlocks.memberUserId, ownerId))
      .orderBy(desc(communityTemplateUnlocks.createdAt)),
    db
      .select({
        id: projectTemplates.id,
        name: projectTemplates.name,
        category: projectTemplates.category,
        genre: projectTemplates.genre,
        sourceTemplateOrigin: projectTemplates.sourceTemplateOrigin,
      })
      .from(projectTemplates)
      .where(and(eq(projectTemplates.ownerUserId, ownerId), eq(projectTemplates.scope, "personal")))
      .orderBy(desc(projectTemplates.createdAt)),
  ]);
  return {
    myListings,
    myUnlocks,
    personalTemplates: personalTemplates.map((tpl) => ({
      ...tpl,
      publishable: !isRestrictedTemplateOrigin(tpl.sourceTemplateOrigin),
    })),
  };
}

export async function publishTemplateLibraryListing(
  sellerId: string,
  input: z.infer<typeof createListingInput>,
) {
  const db = getDatabase();
  const now = new Date();
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, sellerId);
    const [tpl] = await tx
      .select({
        id: projectTemplates.id,
        genre: projectTemplates.genre,
        scope: projectTemplates.scope,
        sourceTemplateOrigin: projectTemplates.sourceTemplateOrigin,
        snapshot: projectTemplates.snapshot,
      })
      .from(projectTemplates)
      .where(
        and(
          eq(projectTemplates.id, input.templateId),
          eq(projectTemplates.ownerUserId, sellerId),
          eq(projectTemplates.scope, "personal"),
        ),
      )
      .limit(1);
    if (!tpl) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const derivedOrigin = await detectDerivedTemplateOrigin(tx, sellerId, tpl);
    if (derivedOrigin !== null) {
      throw new ApiError(403, "TEMPLATE_NOT_ORIGINAL", "templateLibrary.errorNotOriginal");
    }

    const [existing] = await tx
      .select({ id: communityTemplateListings.id })
      .from(communityTemplateListings)
      .where(eq(communityTemplateListings.templateId, tpl.id))
      .limit(1);
    if (existing) throw new ApiError(409, "LISTING_EXISTS", "errors.validation");

    const [created] = await tx
      .insert(communityTemplateListings)
      .values({
        creatorUserId: sellerId,
        templateId: tpl.id,
        slug: toSlug(input.title),
        title: input.title,
        summary: input.summary,
        category: input.category,
        genre: tpl.genre,

        status: "PENDING_REVIEW",
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId: sellerId,
      action: "template_library.listing.submitted",
      entityType: "community_template_listing",
      entityId: created!.id,
      details: { templateId: tpl.id },
    });

    return created!;
  });
}

export async function updateTemplateLibraryListing(
  creatorId: string,
  listingId: string,
  input: z.infer<typeof updateListingInput>,
) {
  const db = getDatabase();
  const now = new Date();
  const updated = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(communityTemplateListings)
      .where(and(eq(communityTemplateListings.id, listingId), eq(communityTemplateListings.creatorUserId, creatorId)))
      .for("update");
    if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const nextStatus = input.status ?? (
      input.title !== undefined
        || input.summary !== undefined
        || input.category !== undefined
        ? "PENDING_REVIEW"
        : existing.status
    );
    if (nextStatus === "PENDING_REVIEW") {
      const [tpl] = await tx
        .select({
          id: projectTemplates.id,
          sourceTemplateOrigin: projectTemplates.sourceTemplateOrigin,
          snapshot: projectTemplates.snapshot,
        })
        .from(projectTemplates)
        .where(eq(projectTemplates.id, existing.templateId))
        .limit(1);
      if (!tpl) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
      const derivedOrigin = await detectDerivedTemplateOrigin(tx, creatorId, tpl);
      if (derivedOrigin !== null) {
        throw new ApiError(403, "TEMPLATE_NOT_ORIGINAL", "templateLibrary.errorNotOriginal");
      }
    }
    const [row] = await tx
      .update(communityTemplateListings)
      .set({
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.summary !== undefined ? { summary: input.summary } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(nextStatus === "PENDING_REVIEW" ? { moderationNote: null } : {}),
        status: nextStatus,
        updatedAt: now,
      })
      .where(eq(communityTemplateListings.id, listingId))
      .returning();
    if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    return row;
  });
  await invalidateCacheTags([CacheTag.templateLibrary], { revalidateNext: true });
  return updated;
}

export async function deleteTemplateLibraryListing(sellerId: string, listingId: string) {
  const db = getDatabase();
  const deleted = await db.transaction(async (tx) => {
    // Lock listing & verify ownership FIRST so non-owners never learn unlock state (404 vs 409)
    // and concurrent unlocks serialize cleanly against deletion.
    const [listing] = await tx
      .select({ id: communityTemplateListings.id })
      .from(communityTemplateListings)
      .where(and(eq(communityTemplateListings.id, listingId), eq(communityTemplateListings.creatorUserId, sellerId)))
      .for("update");
    if (!listing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const [{ unlockCount }] = await tx
      .select({ unlockCount: count() })
      .from(communityTemplateUnlocks)
      .where(eq(communityTemplateUnlocks.listingId, listingId));
    if (Number(unlockCount) > 0) {
      throw new ApiError(409, "LISTING_HAS_UNLOCKS", "errors.conflict");
    }

    await tx.delete(communityTemplateListings).where(eq(communityTemplateListings.id, listingId));
    return { id: listing.id, deleted: true };
  });
  await invalidateCacheTags([CacheTag.templateLibrary], { revalidateNext: true });
  return deleted;
}

const moderationSelectFields = {
  id: communityTemplateListings.id,
  templateId: communityTemplateListings.templateId,
  templateName: projectTemplates.name,
  sourceTemplateOrigin: projectTemplates.sourceTemplateOrigin,
  title: communityTemplateListings.title,
  summary: communityTemplateListings.summary,
  category: communityTemplateListings.category,
  genre: communityTemplateListings.genre,

  status: communityTemplateListings.status,
  moderationNote: communityTemplateListings.moderationNote,
  stats: projectTemplates.stats,
  snapshot: projectTemplates.snapshot,
  creatorEmail: user.email,
  creatorName: user.name,
  createdAt: communityTemplateListings.createdAt,
};

function mapModerationRow(row: {
  id: string;
  templateId: string;
  templateName: string;
  sourceTemplateOrigin: typeof projectTemplates.$inferSelect.sourceTemplateOrigin;
  title: string;
  summary: string;
  category: string;
  genre: string;

  status: typeof communityTemplateListings.$inferSelect.status;
  moderationNote: string | null;
  stats: typeof projectTemplates.$inferSelect.stats;
  snapshot: typeof projectTemplates.$inferSelect.snapshot;
  creatorEmail: string;
  creatorName: string;
  createdAt: Date;
}) {
  const { snapshot, ...rest } = row;
  return {
    ...rest,
    preview: extractTemplatePreview(snapshot),
  };
}

export async function listPendingTemplateLibraryModeration(page = 1, pendingOnly = true, includeNext = false) {
  const db = getDatabase();
  const rows = await db
    .select(moderationSelectFields)
    .from(communityTemplateListings)
    .innerJoin(projectTemplates, eq(projectTemplates.id, communityTemplateListings.templateId))
    .innerJoin(user, eq(user.id, communityTemplateListings.creatorUserId))
    .where(pendingOnly ? eq(communityTemplateListings.status, "PENDING_REVIEW") : undefined)
    .orderBy(pendingOnly ? asc(communityTemplateListings.createdAt) : desc(communityTemplateListings.createdAt), asc(communityTemplateListings.id))
    .limit(includeNext ? 51 : 50).offset((Math.max(1, page) - 1) * 50);
  return rows.map(mapModerationRow);
}

export async function listPendingTemplateLibraryModerationPage(page = 1, pendingOnly = true, limit = 24) {
  const db = getDatabase();
  const safeLimit = Math.min(Math.max(limit, 1), 100);
  const where = pendingOnly ? eq(communityTemplateListings.status, "PENDING_REVIEW") : undefined;
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(communityTemplateListings)
    .where(where);
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const rows = await db
    .select(moderationSelectFields)
    .from(communityTemplateListings)
    .innerJoin(projectTemplates, eq(projectTemplates.id, communityTemplateListings.templateId))
    .innerJoin(user, eq(user.id, communityTemplateListings.creatorUserId))
    .where(where)
    .orderBy(pendingOnly ? asc(communityTemplateListings.createdAt) : desc(communityTemplateListings.createdAt), asc(communityTemplateListings.id))
    .limit(safeLimit)
    .offset((currentPage - 1) * safeLimit);
  return { items: rows.map(mapModerationRow), total, page: currentPage, totalPages, limit: safeLimit };
}

export async function moderateTemplateLibraryListing(
  adminId: string,
  listingId: string,
  input: z.infer<typeof moderateListingInput>,
) {
  const db = getDatabase();
  const now = new Date();
  const statusMap = {
    approve: "APPROVED",
    reject: "REJECTED",
    unpublish: "UNPUBLISHED",
  } as const;
  const nextStatus = statusMap[input.decision];

  const moderated = await db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        id: communityTemplateListings.id,
        creatorUserId: communityTemplateListings.creatorUserId,
        creatorDeletedAt: user.deletedAt,
      })
      .from(communityTemplateListings)
      .innerJoin(user, eq(user.id, communityTemplateListings.creatorUserId))
      .where(eq(communityTemplateListings.id, listingId))
      .for("update");
    if (!current) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    if (nextStatus === "APPROVED" && current.creatorDeletedAt) {
      throw new ApiError(409, "CREATOR_DELETED", "errors.validation");
    }
    if (nextStatus === "APPROVED" && await getActiveAccountBan(current.creatorUserId, tx, now)) {
      throw new ApiError(409, "CREATOR_BANNED", "errors.validation");
    }

    const [updated] = await tx
      .update(communityTemplateListings)
      .set({
        status: nextStatus,
        moderationNote: input.note ?? null,
        reviewedBy: adminId,
        reviewedAt: now,
        updatedAt: now,
      })
      .where(eq(communityTemplateListings.id, listingId))
      .returning();
    if (!updated) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    await tx.insert(auditLogs).values({
      actorUserId: adminId,
      action: `template_library.listing.${input.decision}`,
      entityType: "community_template_listing",
      entityId: listingId,
      details: { status: nextStatus, note: input.note ?? null },
    });
    return updated;
  });
  await invalidateCacheTags([CacheTag.templateLibrary], { revalidateNext: true });
  return moderated;
}

export async function unlockTemplateLibraryListing(
  memberId: string,
  listingId: string,
  now = new Date(),
) {
  const db = getDatabase();
  const result = await db.transaction(async (tx) => {
    const [listing] = await tx.select().from(communityTemplateListings)
      .where(eq(communityTemplateListings.id, listingId)).for("update");
    if (!listing || listing.status !== "APPROVED" || await getActiveAccountBan(listing.creatorUserId, tx, now)) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
    const [creator] = await tx.select({ deletedAt: user.deletedAt }).from(user)
      .where(eq(user.id, listing.creatorUserId)).limit(1);
    if (!creator || creator.deletedAt) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
    if (listing.creatorUserId === memberId) throw new ApiError(409, "SELF_UNLOCK_FORBIDDEN", "errors.validation");
    await lockVerifiedOwner(tx, memberId);
    const [existing] = await tx.select().from(communityTemplateUnlocks)
      .where(and(eq(communityTemplateUnlocks.listingId, listingId), eq(communityTemplateUnlocks.memberUserId, memberId)))
      .limit(1);
    if (existing) return { unlock: existing, templateId: listing.templateId, duplicate: true };
    const [unlock] = await tx.insert(communityTemplateUnlocks).values({
      listingId, memberUserId: memberId, createdAt: now,
    }).returning();
    await tx.update(communityTemplateListings).set({
      unlockCount: sql`${communityTemplateListings.unlockCount} + 1`, updatedAt: now,
    }).where(eq(communityTemplateListings.id, listingId));
    await tx.insert(auditLogs).values({
      actorUserId: memberId, action: "template_library.listing.unlocked", entityType: "community_template_unlock",
      entityId: unlock!.id, details: { listingId, creatorUserId: listing.creatorUserId },
    });
    return { unlock: unlock!, templateId: listing.templateId, duplicate: false };
  });
  if (!result.duplicate) await invalidateCacheTags([CacheTag.templateLibrary], { revalidateNext: true });
  return result;
}
