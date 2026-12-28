import "server-only";
import { and, asc, count, desc, eq, gt, ilike, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { auditLogs, creatorProfiles, portfolioComments, portfolioEntries, portfolioReports, storedImages, universes, user } from "@/db/schema";
import { userAvatarUrl } from "@/modules/asset/avatar";
import { ApiError } from "@/lib/api-error";

export const profileInput = z.strictObject({
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(48),
  displayName: z.string().trim().min(1).max(80),
  bio: z.string().trim().max(500),
  isPublic: z.boolean(),
});

export const entryInput = z.strictObject({
  title: z.string().trim().min(1).max(100),
  preview: z.string().trim().min(1).max(2400),
  published: z.boolean(),
  coverAssetId: z.uuid().nullable().optional(),
  showcaseVideoAssetId: z.uuid().nullable().optional(),
  galleryAssetIds: z.array(z.uuid()).max(6).optional(),
  category: z.string().trim().max(48).optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(8).optional(),
  featured: z.boolean().optional(),
});

export function publicPortfolioMediaUrl(creatorSlug: string, entrySlug: string, assetId: string) {
  return `/api/v1/public/portfolio/${encodeURIComponent(creatorSlug)}/${encodeURIComponent(entrySlug)}/media/${assetId}`;
}

export const commentInput = z.strictObject({ body: z.string().trim().min(2).max(1000) });
export const reportInput = z.strictObject({
  reason: z.enum(["spam", "copyright", "harassment", "privacy", "other"]),
  details: z.string().trim().max(1000).default(""),
});
export const moderationInput = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("comment"), id: z.uuid(), status: z.enum(["approved", "rejected"]) }),
  z.strictObject({ kind: z.literal("report"), id: z.uuid(), status: z.enum(["reviewed", "dismissed"]) }),
]);

function unavailable() {
  return new ApiError(404, "NOT_FOUND", "errors.notFound");
}

function publicText(value: string) {
  return value.normalize("NFC").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
}

function slugFor(title: string) {
  const slug = title.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64).replace(/-+$/g, "");
  return slug || "project";
}

function isUniqueConflict(error: unknown) {
  let current = error;
  for (let depth = 0; depth < 3; depth += 1) {
    if (!current || typeof current !== "object") return false;
    if ("code" in current && current.code === "23505") return true;
    current = "cause" in current ? current.cause : undefined;
  }
  return false;
}

export async function readPortfolioWorkspace(ownerId: string) {
  const db = getDatabase();
  const [profile] = await db.select({
    id: creatorProfiles.id, slug: creatorProfiles.slug, displayName: creatorProfiles.displayName,
    bio: creatorProfiles.bio, isPublic: creatorProfiles.isPublic, ownerImage: user.image,
  }).from(creatorProfiles)
    .leftJoin(user, eq(user.id, creatorProfiles.ownerUserId))
    .where(eq(creatorProfiles.ownerUserId, ownerId)).limit(1);
  const entries = profile ? await db.select({
    id: portfolioEntries.id, universeId: portfolioEntries.universeId, slug: portfolioEntries.slug,
    title: portfolioEntries.title, preview: portfolioEntries.preview, published: portfolioEntries.published,
    coverAssetId: portfolioEntries.coverAssetId,
    showcaseVideoAssetId: portfolioEntries.showcaseVideoAssetId,
    galleryAssetIds: portfolioEntries.galleryAssetIds,
    category: portfolioEntries.category,
    tags: portfolioEntries.tags,
    featured: portfolioEntries.featured,
    viewCount: portfolioEntries.viewCount,
    updatedAt: portfolioEntries.updatedAt,
    universeName: universes.name,
    universeCoverAssetId: universes.coverAssetId,
  }).from(portfolioEntries).innerJoin(universes, eq(portfolioEntries.universeId, universes.id))
    .where(and(eq(portfolioEntries.profileId, profile.id), eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)))
    .orderBy(desc(portfolioEntries.updatedAt), asc(portfolioEntries.createdAt)) : [];
  return {
    profile: profile
      ? {
          id: profile.id,
          slug: profile.slug,
          displayName: profile.displayName,
          bio: profile.bio,
          isPublic: profile.isPublic,
          avatarUrl: userAvatarUrl(ownerId, profile.ownerImage),
        }
      : null,
    entries: entries.map(({ universeCoverAssetId, ...e }) => {
      const publicThumbId = e.coverAssetId ?? e.galleryAssetIds?.[0] ?? null;
      const isLive = Boolean(profile?.isPublic && e.published);
      const coverUrl = publicThumbId
        ? isLive && profile
          ? publicPortfolioMediaUrl(profile.slug, e.slug, publicThumbId)
          : `/api/v1/assets/${publicThumbId}/content`
        : universeCoverAssetId
          ? `/api/v1/assets/${universeCoverAssetId}/content`
          : null;
      return {
        ...e,
        coverUrl,
        showcaseVideoUrl: profile && e.showcaseVideoAssetId ? publicPortfolioMediaUrl(profile.slug, e.slug, e.showcaseVideoAssetId) : null,
      };
    }),
  };
}

export async function readUniversePortfolioEditor(ownerId: string, universeId: string) {
  const db = getDatabase();
  const [project] = await db
    .select({ id: universes.id, name: universes.name, description: universes.description, genre: universes.genre, coverAssetId: universes.coverAssetId })
    .from(universes)
    .where(and(eq(universes.id, universeId), eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)))
    .limit(1);
  if (!project) throw unavailable();
  const [[profile], [entry], media] = await Promise.all([
    db.select({ slug: creatorProfiles.slug, isPublic: creatorProfiles.isPublic })
      .from(creatorProfiles).where(eq(creatorProfiles.ownerUserId, ownerId)).limit(1),
    db.select().from(portfolioEntries).where(eq(portfolioEntries.universeId, universeId)).limit(1),
    db.select({
      id: storedImages.id,
      assetType: storedImages.assetType,
      originalName: storedImages.originalName,
      renderSource: storedImages.renderSource,
      durationMs: storedImages.durationMs,
      createdAt: storedImages.createdAt,
    }).from(storedImages).where(and(
      eq(storedImages.universeId, universeId),
      eq(storedImages.ownerUserId, ownerId),
      inArray(storedImages.assetType, ["image", "video"]),
      isNotNull(storedImages.readyAt),
      isNull(storedImages.archivedAt),
    )).orderBy(desc(storedImages.createdAt)).limit(60),
  ]);
  return {
    profile: profile ?? null,
    project,
    entry: entry ?? null,
    availableMedia: media.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })),
  };
}

export async function savePortfolioProfile(ownerId: string, input: z.infer<typeof profileInput>) {
  const normalized = { ...input, bio: publicText(input.bio), displayName: publicText(input.displayName) };
  if (!normalized.displayName) throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  try {
    return await getDatabase().transaction(async (tx) => {
      const [ownerRow] = await tx.select({ id: user.id, image: user.image }).from(user).where(eq(user.id, ownerId)).for("update");
      const [existing] = await tx.select({ id: creatorProfiles.id }).from(creatorProfiles)
        .where(eq(creatorProfiles.ownerUserId, ownerId)).for("update");
      const [slugOwner] = await tx.select({ ownerUserId: creatorProfiles.ownerUserId }).from(creatorProfiles)
        .where(and(eq(creatorProfiles.slug, normalized.slug), existing ? ne(creatorProfiles.ownerUserId, ownerId) : undefined));
      if (slugOwner) throw new ApiError(409, "PORTFOLIO_SLUG_TAKEN", "portfolio.slugTaken");
      const [saved] = existing
        ? await tx.update(creatorProfiles).set({ ...normalized, updatedAt: new Date() })
          .where(eq(creatorProfiles.ownerUserId, ownerId)).returning({ id: creatorProfiles.id })
        : await tx.insert(creatorProfiles).values({ ...normalized, ownerUserId: ownerId }).returning({ id: creatorProfiles.id });
      return { id: saved!.id, ...normalized, avatarUrl: userAvatarUrl(ownerId, ownerRow?.image) };
    });
  } catch (error) {
    if (isUniqueConflict(error)) throw new ApiError(409, "PORTFOLIO_SLUG_TAKEN", "portfolio.slugTaken");
    throw error;
  }
}

export async function savePortfolioEntry(ownerId: string, universeId: string, input: z.infer<typeof entryInput>) {
  const title = publicText(input.title);
  const preview = publicText(input.preview);
  if (!title || !preview) throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  return getDatabase().transaction(async (tx) => {
    const [project] = await tx.select({ id: universes.id }).from(universes).where(and(
      eq(universes.id, universeId), eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt), isNull(universes.archivedAt),
    )).for("update");
    if (!project) throw unavailable();
    const [profile] = await tx.select({ id: creatorProfiles.id, isPublic: creatorProfiles.isPublic })
      .from(creatorProfiles).where(eq(creatorProfiles.ownerUserId, ownerId)).for("update");
    if (!profile) throw new ApiError(409, "PORTFOLIO_PROFILE_REQUIRED", "portfolio.profileRequired");
    if (input.published && !profile.isPublic) throw new ApiError(409, "PORTFOLIO_PRIVATE", "portfolio.profilePrivate");
    const [existing] = await tx.select({
      id: portfolioEntries.id,
      slug: portfolioEntries.slug,
      coverAssetId: portfolioEntries.coverAssetId,
      showcaseVideoAssetId: portfolioEntries.showcaseVideoAssetId,
      galleryAssetIds: portfolioEntries.galleryAssetIds,
      category: portfolioEntries.category,
      tags: portfolioEntries.tags,
      featured: portfolioEntries.featured,
    }).from(portfolioEntries)
      .where(eq(portfolioEntries.universeId, universeId)).for("update");

    // Validate opt-in published media ownership, readiness, and asset type
    const coverAssetId = input.coverAssetId !== undefined ? input.coverAssetId : (existing?.coverAssetId ?? null);
    const showcaseVideoAssetId = input.showcaseVideoAssetId !== undefined ? input.showcaseVideoAssetId : (existing?.showcaseVideoAssetId ?? null);
    const galleryAssetIds = input.galleryAssetIds !== undefined
      ? [...new Set(input.galleryAssetIds)].slice(0, 6)
      : (existing?.galleryAssetIds ?? []);

    const requestedIds = [...new Set([
      ...(coverAssetId ? [coverAssetId] : []),
      ...(showcaseVideoAssetId ? [showcaseVideoAssetId] : []),
      ...galleryAssetIds,
    ])];
    if (requestedIds.length > 0) {
      const ownedMedia = await tx.select({
        id: storedImages.id,
        assetType: storedImages.assetType,
      }).from(storedImages).where(and(
        inArray(storedImages.id, requestedIds),
        eq(storedImages.universeId, universeId),
        eq(storedImages.ownerUserId, ownerId),
        isNotNull(storedImages.readyAt),
        isNull(storedImages.archivedAt),
      ));
      const mediaMap = new Map(ownedMedia.map((m) => [m.id, m.assetType]));
      if (coverAssetId && mediaMap.get(coverAssetId) !== "image") {
        throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
      }
      if (showcaseVideoAssetId && mediaMap.get(showcaseVideoAssetId) !== "video") {
        throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
      }
      for (const gid of galleryAssetIds) {
        if (mediaMap.get(gid) !== "image") {
          throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
        }
      }
    }

    let slug = existing?.slug ?? slugFor(title);
    if (!existing) {
      const siblingRows = await tx
        .select({ slug: portfolioEntries.slug })
        .from(portfolioEntries)
        .where(eq(portfolioEntries.profileId, profile.id));
      const usedSlugs = new Set(siblingRows.map((row) => row.slug));
      if (usedSlugs.has(slug)) {
        const base = slug;
        let suffix = 2;
        while (usedSlugs.has(slug)) {
          const tag = `-${suffix}`;
          slug = `${base.slice(0, Math.max(1, 64 - tag.length)).replace(/-+$/g, "")}${tag}`;
          suffix += 1;
        }
      }
    }
    const category = input.category !== undefined ? publicText(input.category).slice(0, 48) : (existing?.category ?? "general");
    const tags = input.tags !== undefined
      ? [...new Set(input.tags.map((t) => publicText(t).toLowerCase()).filter(Boolean))].slice(0, 8)
      : (existing?.tags ?? []);
    const featured = input.featured !== undefined ? input.featured : (existing?.featured ?? false);

    const values = {
      profileId: profile.id,
      universeId,
      slug,
      title,
      preview,
      coverAssetId,
      showcaseVideoAssetId,
      galleryAssetIds,
      category: category || "general",
      tags,
      featured,
      published: input.published,
      updatedAt: new Date(),
    };
    const [saved] = existing
      ? await tx.update(portfolioEntries).set(values).where(eq(portfolioEntries.id, existing.id)).returning({ id: portfolioEntries.id })
      : await tx.insert(portfolioEntries).values(values).returning({ id: portfolioEntries.id });
    return { id: saved!.id, ...values };
  });
}

export async function unpublishPortfolioEntry(ownerId: string, universeId: string) {
  const [entry] = await getDatabase().update(portfolioEntries).set({ published: false, updatedAt: new Date() })
    .from(universes).where(and(
      eq(portfolioEntries.universeId, universeId), eq(portfolioEntries.universeId, universes.id),
      eq(universes.ownerUserId, ownerId),
    )).returning({ id: portfolioEntries.id });
  if (!entry) throw unavailable();
  return { id: entry.id, published: false };
}

export async function publicPortfolio(slug: string, viewerId?: string) {
  const db = getDatabase();
  const [profile] = await db.select({
    id: creatorProfiles.id,
    ownerUserId: creatorProfiles.ownerUserId,
    slug: creatorProfiles.slug,
    displayName: creatorProfiles.displayName,
    bio: creatorProfiles.bio,
    ownerImage: user.image,
  }).from(creatorProfiles)
    .leftJoin(user, eq(user.id, creatorProfiles.ownerUserId))
    .where(and(eq(creatorProfiles.slug, slug), eq(creatorProfiles.isPublic, true))).limit(1);
  if (!profile) return null;
  const isOwner = Boolean(viewerId && profile.ownerUserId === viewerId);
  const [entries, comments] = await Promise.all([
    db.select({
      universeId: portfolioEntries.universeId,
      slug: portfolioEntries.slug,
      title: portfolioEntries.title,
      preview: portfolioEntries.preview,
      coverAssetId: portfolioEntries.coverAssetId,
      showcaseVideoAssetId: portfolioEntries.showcaseVideoAssetId,
      galleryAssetIds: portfolioEntries.galleryAssetIds,
      category: portfolioEntries.category,
      tags: portfolioEntries.tags,
      featured: portfolioEntries.featured,
      viewCount: portfolioEntries.viewCount,
      updatedAt: portfolioEntries.updatedAt,
    })
      .from(portfolioEntries).innerJoin(universes, eq(portfolioEntries.universeId, universes.id)).where(and(
        eq(portfolioEntries.profileId, profile.id), eq(portfolioEntries.published, true),
        isNull(universes.deletedAt), isNull(universes.archivedAt),
      )).orderBy(desc(portfolioEntries.featured), desc(portfolioEntries.updatedAt), asc(portfolioEntries.createdAt)),
    db.select({ body: portfolioComments.body, createdAt: portfolioComments.createdAt,
      authorId: user.id, authorName: user.name, authorImage: user.image })
      .from(portfolioComments)
      .leftJoin(user, eq(user.id, portfolioComments.authorUserId))
      .where(and(eq(portfolioComments.profileId, profile.id), eq(portfolioComments.status, "approved")))
      .orderBy(desc(portfolioComments.createdAt)).limit(30),
  ]);
  return {
    profile: {
      id: profile.id,
      slug: profile.slug,
      displayName: profile.displayName,
      bio: profile.bio,
      avatarUrl: userAvatarUrl(profile.ownerUserId, profile.ownerImage),
    },
    isOwner,
    entries: entries.map(({ universeId, ...e }) => ({
      ...e,
      ownerUniverseId: isOwner ? universeId : null,
      coverUrl: e.coverAssetId ? publicPortfolioMediaUrl(profile.slug, e.slug, e.coverAssetId) : null,
      showcaseVideoUrl: e.showcaseVideoAssetId ? publicPortfolioMediaUrl(profile.slug, e.slug, e.showcaseVideoAssetId) : null,
      galleryUrls: (e.galleryAssetIds ?? []).map((gid) => publicPortfolioMediaUrl(profile.slug, e.slug, gid)),
    })),
    comments: comments.map((c) => ({
      body: c.body,
      createdAt: c.createdAt,
      authorName: c.authorName ?? "Creator",
      authorAvatarUrl: c.authorId ? userAvatarUrl(c.authorId, c.authorImage) : null,
    })),
  };
}

export async function publicPortfolioEntry(creatorSlug: string, projectSlug: string, viewerId?: string) {
  const db = getDatabase();
  const [row] = await db
    .select({
      entryId: portfolioEntries.id,
      universeId: portfolioEntries.universeId,
      entrySlug: portfolioEntries.slug,
      title: portfolioEntries.title,
      preview: portfolioEntries.preview,
      coverAssetId: portfolioEntries.coverAssetId,
      showcaseVideoAssetId: portfolioEntries.showcaseVideoAssetId,
      galleryAssetIds: portfolioEntries.galleryAssetIds,
      category: portfolioEntries.category,
      tags: portfolioEntries.tags,
      featured: portfolioEntries.featured,
      viewCount: portfolioEntries.viewCount,
      updatedAt: portfolioEntries.updatedAt,
      profileId: creatorProfiles.id,
      profileSlug: creatorProfiles.slug,
      displayName: creatorProfiles.displayName,
      bio: creatorProfiles.bio,
      ownerUserId: creatorProfiles.ownerUserId,
      ownerImage: user.image,
    })
    .from(portfolioEntries)
    .innerJoin(creatorProfiles, eq(portfolioEntries.profileId, creatorProfiles.id))
    .innerJoin(universes, eq(portfolioEntries.universeId, universes.id))
    .leftJoin(user, eq(user.id, creatorProfiles.ownerUserId))
    .where(and(
      eq(creatorProfiles.slug, creatorSlug),
      eq(creatorProfiles.isPublic, true),
      eq(portfolioEntries.slug, projectSlug),
      eq(portfolioEntries.published, true),
      isNull(universes.deletedAt),
      isNull(universes.archivedAt),
    ))
    .limit(1);
  if (!row) return null;

  const isOwner = Boolean(viewerId && row.ownerUserId === viewerId);
  const [otherRows, comments] = await Promise.all([
    db
      .select({
        slug: portfolioEntries.slug,
        title: portfolioEntries.title,
        preview: portfolioEntries.preview,
        coverAssetId: portfolioEntries.coverAssetId,
        showcaseVideoAssetId: portfolioEntries.showcaseVideoAssetId,
        category: portfolioEntries.category,
        viewCount: portfolioEntries.viewCount,
        updatedAt: portfolioEntries.updatedAt,
      })
      .from(portfolioEntries)
      .innerJoin(universes, eq(portfolioEntries.universeId, universes.id))
      .where(and(
        eq(portfolioEntries.profileId, row.profileId),
        eq(portfolioEntries.published, true),
        ne(portfolioEntries.id, row.entryId),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ))
      .orderBy(desc(portfolioEntries.featured), desc(portfolioEntries.updatedAt))
      .limit(3),
    db
      .select({
        body: portfolioComments.body,
        createdAt: portfolioComments.createdAt,
        authorId: user.id,
        authorName: user.name,
        authorImage: user.image,
      })
      .from(portfolioComments)
      .leftJoin(user, eq(user.id, portfolioComments.authorUserId))
      .where(and(eq(portfolioComments.profileId, row.profileId), eq(portfolioComments.status, "approved")))
      .orderBy(desc(portfolioComments.createdAt))
      .limit(20),
    ...(!isOwner
      ? [
          db
            .update(portfolioEntries)
            .set({ viewCount: sql`${portfolioEntries.viewCount} + 1` })
            .where(eq(portfolioEntries.id, row.entryId))
            .catch(() => undefined),
        ]
      : []),
  ]);

  return {
    profile: {
      id: row.profileId,
      slug: row.profileSlug,
      displayName: row.displayName,
      bio: row.bio,
      avatarUrl: userAvatarUrl(row.ownerUserId, row.ownerImage),
    },
    isOwner,
    ownerUniverseId: isOwner ? row.universeId : null,
    entry: {
      id: row.entryId,
      slug: row.entrySlug,
      title: row.title,
      preview: row.preview,
      category: row.category,
      tags: row.tags ?? [],
      featured: row.featured,
      viewCount: row.viewCount + (isOwner ? 0 : 1),
      updatedAt: row.updatedAt,
      coverUrl: row.coverAssetId ? publicPortfolioMediaUrl(row.profileSlug, row.entrySlug, row.coverAssetId) : null,
      showcaseVideoUrl: row.showcaseVideoAssetId ? publicPortfolioMediaUrl(row.profileSlug, row.entrySlug, row.showcaseVideoAssetId) : null,
      galleryUrls: (row.galleryAssetIds ?? []).map((gid) => publicPortfolioMediaUrl(row.profileSlug, row.entrySlug, gid)),
    },
    otherEntries: otherRows.map((item) => ({
      slug: item.slug,
      title: item.title,
      preview: item.preview,
      category: item.category,
      viewCount: item.viewCount,
      updatedAt: item.updatedAt,
      coverUrl: item.coverAssetId ? publicPortfolioMediaUrl(row.profileSlug, item.slug, item.coverAssetId) : null,
      hasVideo: Boolean(item.showcaseVideoAssetId),
    })),
    comments: comments.map((c) => ({
      body: c.body,
      createdAt: c.createdAt,
      authorName: c.authorName ?? "Creator",
      authorAvatarUrl: c.authorId ? userAvatarUrl(c.authorId, c.authorImage) : null,
    })),
  };
}

/**
 * Strictly authorizes streaming of an explicitly published opt-in portfolio media asset.
 * Private unpublished assets NEVER pass this check.
 */
export async function readPublicPortfolioMedia(creatorSlug: string, entrySlug: string, assetId: string) {
  const db = getDatabase();
  const [entry] = await db
    .select({
      universeId: portfolioEntries.universeId,
      coverAssetId: portfolioEntries.coverAssetId,
      showcaseVideoAssetId: portfolioEntries.showcaseVideoAssetId,
      galleryAssetIds: portfolioEntries.galleryAssetIds,
    })
    .from(portfolioEntries)
    .innerJoin(creatorProfiles, eq(portfolioEntries.profileId, creatorProfiles.id))
    .innerJoin(universes, eq(portfolioEntries.universeId, universes.id))
    .where(and(
      eq(creatorProfiles.slug, creatorSlug),
      eq(creatorProfiles.isPublic, true),
      eq(portfolioEntries.slug, entrySlug),
      eq(portfolioEntries.published, true),
      isNull(universes.deletedAt),
      isNull(universes.archivedAt),
    ))
    .limit(1);
  if (!entry) return null;

  const allowedIds = new Set<string>([
    ...(entry.coverAssetId ? [entry.coverAssetId] : []),
    ...(entry.showcaseVideoAssetId ? [entry.showcaseVideoAssetId] : []),
    ...(entry.galleryAssetIds ?? []),
  ]);
  if (!allowedIds.has(assetId)) return null;

  const [asset] = await db
    .select({
      id: storedImages.id,
      storageOwnerId: storedImages.ownerUserId,
      universeId: storedImages.universeId,
      assetType: storedImages.assetType,
      originalName: storedImages.originalName,
      mime: storedImages.mime,
      bytes: storedImages.bytes,
    })
    .from(storedImages)
    .where(and(
      eq(storedImages.id, assetId),
      eq(storedImages.universeId, entry.universeId),
      isNotNull(storedImages.readyAt),
      isNull(storedImages.archivedAt),
    ))
    .limit(1);
  return asset ?? null;
}

async function visibleProfile(slug: string) {
  const [profile] = await getDatabase().select({ id: creatorProfiles.id, ownerUserId: creatorProfiles.ownerUserId }).from(creatorProfiles)
    .where(and(eq(creatorProfiles.slug, slug), eq(creatorProfiles.isPublic, true))).limit(1);
  if (!profile) throw unavailable();
  return profile;
}

export async function addPortfolioComment(authorId: string, slug: string, body: string) {
  const profile = await visibleProfile(slug);
  if (profile.ownerUserId === authorId) throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  const text = publicText(body);
  if (text.length < 2 || text.length > 1000) throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  return getDatabase().transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, authorId)).for("update");
    const [{ recent }] = await tx.select({ recent: count() }).from(portfolioComments).where(and(
      eq(portfolioComments.authorUserId, authorId), gt(portfolioComments.createdAt, new Date(Date.now() - 60 * 60_000)),
    ));
    if (recent >= 5) throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", 3600);
    const [comment] = await tx.insert(portfolioComments).values({ profileId: profile.id, authorUserId: authorId, body: text })
      .returning({ id: portfolioComments.id, status: portfolioComments.status });
    return comment!;
  });
}

export async function reportPortfolio(reporterId: string, slug: string, input: z.infer<typeof reportInput>) {
  const profile = await visibleProfile(slug);
  if (profile.ownerUserId === reporterId) throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  const details = publicText(input.details);
  try {
    const [report] = await getDatabase().insert(portfolioReports).values({
      profileId: profile.id, reporterUserId: reporterId, reason: input.reason, details,
    }).returning({ id: portfolioReports.id, status: portfolioReports.status });
    return report!;
  } catch (error) {
    if (isUniqueConflict(error)) throw new ApiError(409, "REPORT_ALREADY_SENT", "portfolio.reportAlreadySent");
    throw error;
  }
}

export async function moderatePortfolio(role: string, input: z.infer<typeof moderationInput>, actorId?: string) {
  if (role !== "admin") throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  const db = getDatabase();
  const now = new Date();
  return db.transaction(async (tx) => {
    const item = input.kind === "comment"
      ? (await tx.update(portfolioComments).set({ status: input.status, reviewedAt: now }).where(and(
        eq(portfolioComments.id, input.id), eq(portfolioComments.status, "pending"),
      )).returning({ id: portfolioComments.id, status: portfolioComments.status }))[0]
      : (await tx.update(portfolioReports).set({ status: input.status, reviewedAt: now }).where(and(
        eq(portfolioReports.id, input.id), eq(portfolioReports.status, "pending"),
      )).returning({ id: portfolioReports.id, status: portfolioReports.status }))[0];
    if (item) {
      await tx.insert(auditLogs).values({ actorUserId: actorId ?? null, action: `portfolio.${input.kind}.${input.status}`,
        entityType: `portfolio_${input.kind}`, entityId: item.id, details: { status: item.status } });
      return item;
    }

    const existing = input.kind === "comment"
      ? (await tx.select({ id: portfolioComments.id, status: portfolioComments.status }).from(portfolioComments)
        .where(eq(portfolioComments.id, input.id)).limit(1))[0]
      : (await tx.select({ id: portfolioReports.id, status: portfolioReports.status }).from(portfolioReports)
        .where(eq(portfolioReports.id, input.id)).limit(1))[0];
    if (!existing) throw unavailable();
    if (existing.status === input.status) return existing;
    throw new ApiError(409, "MODERATION_CONFLICT", "portfolio.moderationConflict");
  });
}

export async function portfolioModerationQueue(role: string) {
  if (role !== "admin") throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  const db = getDatabase();
  const [comments, reports] = await Promise.all([
    db.select({ id: portfolioComments.id, body: portfolioComments.body, createdAt: portfolioComments.createdAt,
      slug: creatorProfiles.slug, displayName: creatorProfiles.displayName })
      .from(portfolioComments).innerJoin(creatorProfiles, eq(portfolioComments.profileId, creatorProfiles.id))
      .where(eq(portfolioComments.status, "pending")).orderBy(asc(portfolioComments.createdAt)).limit(50),
    db.select({ id: portfolioReports.id, reason: portfolioReports.reason, details: portfolioReports.details,
      createdAt: portfolioReports.createdAt, slug: creatorProfiles.slug, displayName: creatorProfiles.displayName })
      .from(portfolioReports).innerJoin(creatorProfiles, eq(portfolioReports.profileId, creatorProfiles.id))
      .where(eq(portfolioReports.status, "pending")).orderBy(asc(portfolioReports.createdAt)).limit(50),
  ]);
  return { comments, reports };
}

export type PublishedPortfolioItem = {
  id: string;
  slug: string;
  title: string;
  preview: string;
  category: string;
  tags: string[];
  featured: boolean;
  viewCount: number;
  coverUrl: string | null;
  hasShowcaseVideo: boolean;
  updatedAt: Date;
  creatorSlug: string;
  creatorDisplayName: string;
  creatorAvatarUrl?: string | null;
};

export async function listPublishedPortfolios({
  viewerId,
  page = 1,
  pageSize = 12,
  excludeOwn = true,
  search,
  category,
}: {
  viewerId: string;
  page?: number;
  pageSize?: number;
  excludeOwn?: boolean;
  search?: string;
  category?: string;
}) {
  const db = getDatabase();
  const safePageSize = Math.min(Math.max(1, Math.trunc(pageSize)), 48);
  const escaped = search?.trim()
    ? `%${search.trim().replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`
    : null;
  const where = and(
    eq(portfolioEntries.published, true),
    eq(creatorProfiles.isPublic, true),
    isNull(universes.deletedAt),
    isNull(universes.archivedAt),
    excludeOwn ? ne(creatorProfiles.ownerUserId, viewerId) : undefined,
    category?.trim() ? eq(portfolioEntries.category, category.trim()) : undefined,
    escaped ? or(
      ilike(portfolioEntries.title, escaped),
      ilike(portfolioEntries.preview, escaped),
      ilike(creatorProfiles.displayName, escaped),
    ) : undefined,
  );

  const [{ total }] = await db.select({ total: count() })
    .from(portfolioEntries)
    .innerJoin(creatorProfiles, eq(portfolioEntries.profileId, creatorProfiles.id))
    .innerJoin(universes, eq(portfolioEntries.universeId, universes.id))
    .where(where);

  const totalPages = Math.max(1, Math.ceil(total / safePageSize));
  const safePage = Math.min(Math.max(1, Math.trunc(page)), totalPages);
  const offset = (safePage - 1) * safePageSize;

  const rawItems = total > 0
    ? await db.select({
      id: portfolioEntries.id,
      slug: portfolioEntries.slug,
      title: portfolioEntries.title,
      preview: portfolioEntries.preview,
      category: portfolioEntries.category,
      tags: portfolioEntries.tags,
      featured: portfolioEntries.featured,
      viewCount: portfolioEntries.viewCount,
      coverAssetId: portfolioEntries.coverAssetId,
      galleryAssetIds: portfolioEntries.galleryAssetIds,
      showcaseVideoAssetId: portfolioEntries.showcaseVideoAssetId,
      updatedAt: portfolioEntries.updatedAt,
      creatorSlug: creatorProfiles.slug,
      creatorDisplayName: creatorProfiles.displayName,
      ownerUserId: creatorProfiles.ownerUserId,
      ownerImage: user.image,
    })
      .from(portfolioEntries)
      .innerJoin(creatorProfiles, eq(portfolioEntries.profileId, creatorProfiles.id))
      .leftJoin(user, eq(user.id, creatorProfiles.ownerUserId))
      .innerJoin(universes, eq(portfolioEntries.universeId, universes.id))
      .where(where)
      .orderBy(desc(portfolioEntries.featured), desc(portfolioEntries.updatedAt), desc(portfolioEntries.id))
      .limit(safePageSize)
      .offset(offset)
    : [];
  const items: PublishedPortfolioItem[] = rawItems.map(({ ownerUserId, ownerImage, coverAssetId, galleryAssetIds, showcaseVideoAssetId, ...item }) => {
    const thumbAssetId = coverAssetId ?? galleryAssetIds?.[0] ?? null;
    return {
      ...item,
      tags: item.tags ?? [],
      coverUrl: thumbAssetId ? publicPortfolioMediaUrl(item.creatorSlug, item.slug, thumbAssetId) : null,
      hasShowcaseVideo: Boolean(showcaseVideoAssetId),
      creatorAvatarUrl: userAvatarUrl(ownerUserId, ownerImage),
    };
  });

  return { items, total, page: safePage, pageSize: safePageSize, totalPages };
}
