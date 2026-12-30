import "server-only";
import { and, asc, count, desc, eq, ilike, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  auditLogs,
  billingReviews,
  creatorProfiles,
  creditLedger,
  marketplaceListings,
  marketplacePurchases,
  projectTemplates,
  user,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getActiveAccountBan, notActivelyBanned } from "@/modules/account/moderation";
import { cachedRead, invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag, hashCachePart } from "@/lib/cache/tags";
import { expireAndReadCredit, grantCredit, lockVerifiedOwner } from "@/modules/credit/ledger";
import {
  detectDerivedTemplateOrigin,
  extractTemplatePreview,
  isRestrictedTemplateOrigin,
  type MarketplaceTemplatePreview,
} from "./origin-guard";

export type { MarketplaceTemplatePreview };

const PLATFORM_FEE_BPS = 2000; // 20% platform fee, 80% creator payout

export const MARKETPLACE_EXCLUDED_CREDIT_SOURCES = new Set(["WELCOME", "BONUS_RESET"]);

export function isMarketplaceEligibleCreditSource(source: string): boolean {
  return !MARKETPLACE_EXCLUDED_CREDIT_SOURCES.has(source);
}

export const createListingInput = z.strictObject({
  templateId: z.uuid(),
  title: z.string().trim().min(3).max(120),
  summary: z.string().trim().max(1000).default(""),
  category: z.string().trim().min(2).max(48).default("general"),
  priceCredits: z.number().int().min(0).max(2000).default(0),
});

export const updateListingInput = z.strictObject({
  title: z.string().trim().min(3).max(120).optional(),
  summary: z.string().trim().max(1000).optional(),
  category: z.string().trim().min(2).max(48).optional(),
  priceCredits: z.number().int().min(0).max(2000).optional(),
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
    .replace(/^-+|-+$/g, "")
    .slice(0, 56);
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${base || "pack"}-${suffix}`;
}

export function calculateMarketplaceSplit(priceCredits: number) {
  if (priceCredits <= 0) {
    return { priceCredits: 0, sellerPayoutCredits: 0, platformFeeCredits: 0 };
  }
  const platformFeeCredits = Math.ceil((priceCredits * PLATFORM_FEE_BPS) / 10_000);
  const sellerPayoutCredits = Math.max(0, priceCredits - platformFeeCredits);
  return { priceCredits, sellerPayoutCredits, platformFeeCredits };
}

export async function listMarketplaceListings(
  filters?: { category?: string; genre?: string; q?: string; maxPrice?: number; page?: number; listingId?: string },
  viewerId?: string | null,
) {
  const db = getDatabase();
  const qTerm = filters?.q?.trim();
  const pattern = qTerm ? `%${qTerm.replace(/[\\%_]/g, "\\$&")}%` : null;

  const rows = await db
    .select({
      id: marketplaceListings.id,
      slug: marketplaceListings.slug,
      templateId: marketplaceListings.templateId,
      sellerUserId: marketplaceListings.sellerUserId,
      sellerName: sql<string>`coalesce(${creatorProfiles.displayName}, ${user.name})`,
      title: marketplaceListings.title,
      summary: marketplaceListings.summary,
      category: marketplaceListings.category,
      genre: marketplaceListings.genre,
      priceCredits: marketplaceListings.priceCredits,
      purchaseCount: marketplaceListings.purchaseCount,
      stats: projectTemplates.stats,
      createdAt: marketplaceListings.createdAt,
    })
    .from(marketplaceListings)
    .innerJoin(projectTemplates, eq(projectTemplates.id, marketplaceListings.templateId))
    .innerJoin(user, eq(user.id, marketplaceListings.sellerUserId))
    .leftJoin(creatorProfiles, eq(creatorProfiles.ownerUserId, marketplaceListings.sellerUserId))
    .where(
      and(
        eq(marketplaceListings.status, "APPROVED"),
        isNull(user.deletedAt),
        notActivelyBanned(marketplaceListings.sellerUserId),
        filters?.listingId ? eq(marketplaceListings.id, filters.listingId) : undefined,
        filters?.category ? eq(marketplaceListings.category, filters.category) : undefined,
        filters?.genre ? eq(marketplaceListings.genre, filters.genre) : undefined,
        typeof filters?.maxPrice === "number" ? lte(marketplaceListings.priceCredits, filters.maxPrice) : undefined,
        pattern ? or(ilike(marketplaceListings.title, pattern), ilike(marketplaceListings.summary, pattern)) : undefined,
      ),
    )
    .orderBy(desc(marketplaceListings.purchaseCount), desc(marketplaceListings.createdAt), desc(marketplaceListings.id))
    .limit(filters?.page === undefined ? 60 : 61)
    .offset((Math.max(1, filters?.page ?? 1) - 1) * 60);

  let purchasedIds = new Set<string>();
  if (viewerId && rows.length > 0) {
    const purchases = await db
      .select({ listingId: marketplacePurchases.listingId })
      .from(marketplacePurchases)
      .where(eq(marketplacePurchases.buyerUserId, viewerId));
    purchasedIds = new Set(purchases.map((p) => p.listingId));
  }

  return rows.map((row) => ({
    ...row,
    owned: Boolean(viewerId && (row.sellerUserId === viewerId || purchasedIds.has(row.id))),
  }));
}

type CachedMarketplaceListingRow = {
  id: string;
  slug: string;
  templateId: string;
  sellerUserId: string;
  sellerName: string;
  title: string;
  summary: string;
  category: string;
  genre: string;
  priceCredits: number;
  purchaseCount: number;
  stats: typeof projectTemplates.$inferSelect.stats;
  createdAtIso: string;
};

type CachedMarketplacePage = {
  items: CachedMarketplaceListingRow[];
  total: number;
  page: number;
  totalPages: number;
  limit: number;
};

export async function listMarketplaceListingsPage(
  filters?: { category?: string; genre?: string; q?: string; maxPrice?: number; page?: number; limit?: number; listingId?: string },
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
      maxPrice: typeof filters?.maxPrice === "number" ? filters.maxPrice : null,
      listingId: filters?.listingId ?? null,
      page: requestedPage,
      limit,
    }),
  )}`;

  const cached = await cachedRead<CachedMarketplacePage>({
    namespace: "marketplace",
    key: cacheKey,
    tags: [CacheTag.marketplace],
    ttlSeconds: 120,
    staleSeconds: 45,
    l1TtlSeconds: 10,
    loader: async () => {
      const pattern = qTerm ? `%${qTerm.replace(/[\\%_]/g, "\\$&")}%` : null;
      const where = and(
        eq(marketplaceListings.status, "APPROVED"),
        isNull(user.deletedAt),
        notActivelyBanned(marketplaceListings.sellerUserId),
        filters?.listingId ? eq(marketplaceListings.id, filters.listingId) : undefined,
        filters?.category ? eq(marketplaceListings.category, filters.category) : undefined,
        filters?.genre ? eq(marketplaceListings.genre, filters.genre) : undefined,
        typeof filters?.maxPrice === "number" ? lte(marketplaceListings.priceCredits, filters.maxPrice) : undefined,
        pattern ? or(ilike(marketplaceListings.title, pattern), ilike(marketplaceListings.summary, pattern)) : undefined,
      );

      const [{ value: total = 0 } = { value: 0 }] = await db
        .select({ value: sql<number>`count(*)::int` })
        .from(marketplaceListings)
        .innerJoin(projectTemplates, eq(projectTemplates.id, marketplaceListings.templateId))
        .innerJoin(user, eq(user.id, marketplaceListings.sellerUserId))
        .where(where);
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const currentPage = Math.min(requestedPage, totalPages);

      const rows = await db
        .select({
          id: marketplaceListings.id,
          slug: marketplaceListings.slug,
          templateId: marketplaceListings.templateId,
          sellerUserId: marketplaceListings.sellerUserId,
          sellerName: sql<string>`coalesce(${creatorProfiles.displayName}, ${user.name})`,
          title: marketplaceListings.title,
          summary: marketplaceListings.summary,
          category: marketplaceListings.category,
          genre: marketplaceListings.genre,
          priceCredits: marketplaceListings.priceCredits,
          purchaseCount: marketplaceListings.purchaseCount,
          stats: projectTemplates.stats,
          createdAt: marketplaceListings.createdAt,
        })
        .from(marketplaceListings)
        .innerJoin(projectTemplates, eq(projectTemplates.id, marketplaceListings.templateId))
        .innerJoin(user, eq(user.id, marketplaceListings.sellerUserId))
        .leftJoin(creatorProfiles, eq(creatorProfiles.ownerUserId, marketplaceListings.sellerUserId))
        .where(where)
        .orderBy(desc(marketplaceListings.purchaseCount), desc(marketplaceListings.createdAt), desc(marketplaceListings.id))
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

  let purchasedIds = new Set<string>();
  if (viewerId && cached.items.length > 0) {
    const purchases = await db
      .select({ listingId: marketplacePurchases.listingId })
      .from(marketplacePurchases)
      .where(eq(marketplacePurchases.buyerUserId, viewerId));
    purchasedIds = new Set(purchases.map((p) => p.listingId));
  }

  return {
    items: cached.items.map(({ createdAtIso, ...row }) => ({
      ...row,
      createdAt: new Date(createdAtIso),
      owned: Boolean(viewerId && (row.sellerUserId === viewerId || purchasedIds.has(row.id))),
    })),
    total: cached.total,
    page: cached.page,
    totalPages: cached.totalPages,
    limit: cached.limit,
  };
}

export async function listUserMarketplaceData(ownerId: string) {
  const db = getDatabase();
  const [myListings, myPurchases, personalTemplates] = await Promise.all([
    db
      .select()
      .from(marketplaceListings)
      .where(eq(marketplaceListings.sellerUserId, ownerId))
      .orderBy(desc(marketplaceListings.createdAt)),
    db
      .select({
        purchaseId: marketplacePurchases.id,
        listingId: marketplaceListings.id,
        templateId: marketplaceListings.templateId,
        title: marketplaceListings.title,
        priceCredits: marketplacePurchases.priceCredits,
        purchasedAt: marketplacePurchases.createdAt,
      })
      .from(marketplacePurchases)
      .innerJoin(marketplaceListings, eq(marketplaceListings.id, marketplacePurchases.listingId))
      .where(eq(marketplacePurchases.buyerUserId, ownerId))
      .orderBy(desc(marketplacePurchases.createdAt)),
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
    myPurchases,
    personalTemplates: personalTemplates.map((tpl) => ({
      ...tpl,
      publishable: !isRestrictedTemplateOrigin(tpl.sourceTemplateOrigin),
    })),
  };
}

export async function publishMarketplaceListing(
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
      throw new ApiError(403, "TEMPLATE_NOT_ORIGINAL", "marketplace.errorNotOriginal");
    }

    const [existing] = await tx
      .select({ id: marketplaceListings.id })
      .from(marketplaceListings)
      .where(eq(marketplaceListings.templateId, tpl.id))
      .limit(1);
    if (existing) throw new ApiError(409, "LISTING_EXISTS", "errors.validation");

    const [created] = await tx
      .insert(marketplaceListings)
      .values({
        sellerUserId: sellerId,
        templateId: tpl.id,
        slug: toSlug(input.title),
        title: input.title,
        summary: input.summary,
        category: input.category,
        genre: tpl.genre,
        priceCredits: input.priceCredits,
        status: "PENDING_REVIEW",
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId: sellerId,
      action: "marketplace.listing.submitted",
      entityType: "marketplace_listing",
      entityId: created!.id,
      details: { templateId: tpl.id, priceCredits: input.priceCredits },
    });

    return created!;
  });
}

export async function updateMarketplaceListing(
  sellerId: string,
  listingId: string,
  input: z.infer<typeof updateListingInput>,
) {
  const db = getDatabase();
  const now = new Date();
  const [existing] = await db
    .select()
    .from(marketplaceListings)
    .where(and(eq(marketplaceListings.id, listingId), eq(marketplaceListings.sellerUserId, sellerId)))
    .limit(1);
  if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const nextStatus = input.status ?? (
    input.title !== undefined
      || input.summary !== undefined
      || input.category !== undefined
      || input.priceCredits !== undefined
      ? "PENDING_REVIEW"
      : existing.status
  );
  if (nextStatus === "PENDING_REVIEW") {
    const [tpl] = await db
      .select({
        id: projectTemplates.id,
        sourceTemplateOrigin: projectTemplates.sourceTemplateOrigin,
        snapshot: projectTemplates.snapshot,
      })
      .from(projectTemplates)
      .where(eq(projectTemplates.id, existing.templateId))
      .limit(1);
    if (!tpl) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    const derivedOrigin = await db.transaction((tx) => detectDerivedTemplateOrigin(tx, sellerId, tpl));
    if (derivedOrigin !== null) {
      throw new ApiError(403, "TEMPLATE_NOT_ORIGINAL", "marketplace.errorNotOriginal");
    }
  }
  const [updated] = await db
    .update(marketplaceListings)
    .set({
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.summary !== undefined ? { summary: input.summary } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.priceCredits !== undefined ? { priceCredits: input.priceCredits } : {}),
      ...(nextStatus === "PENDING_REVIEW" ? { moderationNote: null } : {}),
      status: nextStatus,
      updatedAt: now,
    })
    .where(eq(marketplaceListings.id, listingId))
    .returning();
  await invalidateCacheTags([CacheTag.marketplace], { revalidateNext: true });
  return updated!;
}

export async function deleteMarketplaceListing(sellerId: string, listingId: string) {
  const db = getDatabase();
  const deleted = await db.transaction(async (tx) => {
    // Lock listing & verify ownership FIRST so non-owners never learn purchase state (404 vs 409)
    // and concurrent purchases serialize cleanly against deletion.
    const [listing] = await tx
      .select({ id: marketplaceListings.id })
      .from(marketplaceListings)
      .where(and(eq(marketplaceListings.id, listingId), eq(marketplaceListings.sellerUserId, sellerId)))
      .for("update");
    if (!listing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const [{ purchaseCount }] = await tx
      .select({ purchaseCount: count() })
      .from(marketplacePurchases)
      .where(eq(marketplacePurchases.listingId, listingId));
    if (Number(purchaseCount) > 0) {
      throw new ApiError(409, "LISTING_HAS_PURCHASES", "errors.conflict");
    }

    await tx.delete(marketplaceListings).where(eq(marketplaceListings.id, listingId));
    return { id: listing.id, deleted: true };
  });
  await invalidateCacheTags([CacheTag.marketplace], { revalidateNext: true });
  return deleted;
}

const moderationSelectFields = {
  id: marketplaceListings.id,
  templateId: marketplaceListings.templateId,
  templateName: projectTemplates.name,
  sourceTemplateOrigin: projectTemplates.sourceTemplateOrigin,
  title: marketplaceListings.title,
  summary: marketplaceListings.summary,
  category: marketplaceListings.category,
  genre: marketplaceListings.genre,
  priceCredits: marketplaceListings.priceCredits,
  status: marketplaceListings.status,
  moderationNote: marketplaceListings.moderationNote,
  stats: projectTemplates.stats,
  snapshot: projectTemplates.snapshot,
  sellerEmail: user.email,
  sellerName: user.name,
  createdAt: marketplaceListings.createdAt,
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
  priceCredits: number;
  status: typeof marketplaceListings.$inferSelect.status;
  moderationNote: string | null;
  stats: typeof projectTemplates.$inferSelect.stats;
  snapshot: typeof projectTemplates.$inferSelect.snapshot;
  sellerEmail: string;
  sellerName: string;
  createdAt: Date;
}) {
  const { snapshot, ...rest } = row;
  return {
    ...rest,
    preview: extractTemplatePreview(snapshot),
  };
}

export async function listPendingMarketplaceModeration(page = 1, pendingOnly = true, includeNext = false) {
  const db = getDatabase();
  const rows = await db
    .select(moderationSelectFields)
    .from(marketplaceListings)
    .innerJoin(projectTemplates, eq(projectTemplates.id, marketplaceListings.templateId))
    .innerJoin(user, eq(user.id, marketplaceListings.sellerUserId))
    .where(pendingOnly ? eq(marketplaceListings.status, "PENDING_REVIEW") : undefined)
    .orderBy(pendingOnly ? asc(marketplaceListings.createdAt) : desc(marketplaceListings.createdAt), asc(marketplaceListings.id))
    .limit(includeNext ? 51 : 50).offset((Math.max(1, page) - 1) * 50);
  return rows.map(mapModerationRow);
}

export async function listPendingMarketplaceModerationPage(page = 1, pendingOnly = true, limit = 24) {
  const db = getDatabase();
  const safeLimit = Math.min(Math.max(limit, 1), 100);
  const where = pendingOnly ? eq(marketplaceListings.status, "PENDING_REVIEW") : undefined;
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(marketplaceListings)
    .where(where);
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const rows = await db
    .select(moderationSelectFields)
    .from(marketplaceListings)
    .innerJoin(projectTemplates, eq(projectTemplates.id, marketplaceListings.templateId))
    .innerJoin(user, eq(user.id, marketplaceListings.sellerUserId))
    .where(where)
    .orderBy(pendingOnly ? asc(marketplaceListings.createdAt) : desc(marketplaceListings.createdAt), asc(marketplaceListings.id))
    .limit(safeLimit)
    .offset((currentPage - 1) * safeLimit);
  return { items: rows.map(mapModerationRow), total, page: currentPage, totalPages, limit: safeLimit };
}

export async function moderateMarketplaceListing(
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
    const [updated] = await tx
      .update(marketplaceListings)
      .set({
        status: nextStatus,
        moderationNote: input.note ?? null,
        reviewedBy: adminId,
        reviewedAt: now,
        updatedAt: now,
      })
      .where(eq(marketplaceListings.id, listingId))
      .returning();
    if (!updated) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    await tx.insert(auditLogs).values({
      actorUserId: adminId,
      action: `marketplace.listing.${input.decision}`,
      entityType: "marketplace_listing",
      entityId: listingId,
      details: { status: nextStatus, note: input.note ?? null },
    });
    return updated;
  });
  await invalidateCacheTags([CacheTag.marketplace], { revalidateNext: true });
  return moderated;
}

export async function purchaseMarketplaceListing(
  buyerId: string,
  listingId: string,
  idempotencyKey: string,
  now = new Date(),
  expectedPriceCredits?: number,
) {
  const db = getDatabase();
  const result = await db.transaction(async (tx) => {
    const [listing] = await tx
      .select()
      .from(marketplaceListings)
      .where(eq(marketplaceListings.id, listingId))
      .for("update");
    if (!listing || listing.status !== "APPROVED") {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
    if (listing.sellerUserId === buyerId) {
      throw new ApiError(409, "SELF_PURCHASE_FORBIDDEN", "errors.validation");
    }
    if (await getActiveAccountBan(listing.sellerUserId, tx, now)) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }

    // Lock buyer & seller in deterministic UUID order to prevent deadlocks
    const orderedIds = [buyerId, listing.sellerUserId].sort();
    for (const uid of orderedIds) {
      await tx.select({ id: user.id }).from(user).where(eq(user.id, uid)).for("update");
    }
    await lockVerifiedOwner(tx, buyerId);

    const [openReview] = await tx
      .select({ id: billingReviews.id })
      .from(billingReviews)
      .where(and(eq(billingReviews.ownerUserId, buyerId), isNull(billingReviews.resolvedAt)))
      .limit(1);
    if (openReview) {
      throw new ApiError(403, "BILLING_REVIEW", "errors.billingReview");
    }

    // Check idempotency key OR existing purchase of this listing by buyer
    const [byKey] = await tx
      .select()
      .from(marketplacePurchases)
      .where(and(eq(marketplacePurchases.buyerUserId, buyerId), eq(marketplacePurchases.idempotencyKey, idempotencyKey)))
      .limit(1);
    if (byKey) {
      if (byKey.listingId !== listingId) {
        throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "errors.idempotencyConflict");
      }
      return { purchase: byKey, templateId: listing.templateId, duplicate: true };
    }

    const [alreadyOwned] = await tx
      .select()
      .from(marketplacePurchases)
      .where(and(eq(marketplacePurchases.listingId, listingId), eq(marketplacePurchases.buyerUserId, buyerId)))
      .limit(1);
    if (alreadyOwned) {
      return { purchase: alreadyOwned, templateId: listing.templateId, duplicate: true };
    }

    if (expectedPriceCredits !== undefined && expectedPriceCredits !== listing.priceCredits) throw new ApiError(409, "PRICE_CHANGED", "errors.validation");
    const split = calculateMarketplaceSplit(listing.priceCredits);

    // Insert purchase row first so we have purchase.id for idempotent ledger event keys
    const [purchase] = await tx
      .insert(marketplacePurchases)
      .values({
        listingId: listing.id,
        buyerUserId: buyerId,
        sellerUserId: listing.sellerUserId,
        priceCredits: split.priceCredits,
        sellerPayoutCredits: split.sellerPayoutCredits,
        platformFeeCredits: split.platformFeeCredits,
        idempotencyKey,
        createdAt: now,
      })
      .returning();

    if (split.priceCredits > 0) {
      // Anti-abuse: exclude WELCOME and BONUS_RESET credits from marketplace credit transfers!
      const balances = await expireAndReadCredit(tx, buyerId, now);
      const eligibleGrants = balances.grants
        .filter((g) => isMarketplaceEligibleCreditSource(g.source) && g.available > 0)
        .sort((a, b) => {
          const expA = a.expiresAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
          const expB = b.expiresAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
          return expA - expB || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
        });
      const eligibleAvailable = eligibleGrants.reduce((sum, g) => sum + g.available, 0);
      if (eligibleAvailable < split.priceCredits) {
        throw new ApiError(403, "INSUFFICIENT_CREDITS", "errors.insufficientCredits");
      }

      let remaining = split.priceCredits;
      for (const grant of eligibleGrants) {
        const take = Math.min(remaining, grant.available);
        await tx.insert(creditLedger).values({
          ownerUserId: buyerId,
          grantId: grant.id,
          eventKey: `marketplace:buy:${purchase!.id}:${grant.id}`,
          type: "ADJUSTMENT",
          availableDelta: -take,
          reservedDelta: 0,
          createdAt: now,
        });
        remaining -= take;
        if (remaining === 0) break;
      }

      if (split.sellerPayoutCredits > 0) {
        const sellerGrantId = await grantCredit(
          tx,
          listing.sellerUserId,
          "MARKETPLACE",
          `marketplace:payout:${purchase!.id}`,
          split.sellerPayoutCredits,
          null,
        );
        if (sellerGrantId) {
          await tx
            .update(marketplacePurchases)
            .set({ sellerGrantId })
            .where(eq(marketplacePurchases.id, purchase!.id));
        }
      }
    }

    await tx
      .update(marketplaceListings)
      .set({
        purchaseCount: sql`${marketplaceListings.purchaseCount} + 1`,
        updatedAt: now,
      })
      .where(eq(marketplaceListings.id, listing.id));

    await tx.insert(auditLogs).values({
      actorUserId: buyerId,
      action: "marketplace.listing.purchased",
      entityType: "marketplace_purchase",
      entityId: purchase!.id,
      details: {
        listingId: listing.id,
        sellerUserId: listing.sellerUserId,
        priceCredits: split.priceCredits,
        sellerPayoutCredits: split.sellerPayoutCredits,
        platformFeeCredits: split.platformFeeCredits,
      },
    });

    return { purchase: purchase!, templateId: listing.templateId, duplicate: false };
  });
  if (!result.duplicate) {
    await invalidateCacheTags([CacheTag.marketplace], { revalidateNext: true });
  }
  return result;
}
