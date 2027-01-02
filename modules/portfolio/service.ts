import "server-only";
import { and, asc, count, desc, eq, gt, ilike, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { auditLogs, creatorProfiles, portfolioComments, portfolioEntries, portfolioReports, storedImages, universes, user } from "@/db/schema";
import { userAvatarUrl } from "@/modules/asset/avatar";
import { notActivelyBanned } from "@/modules/account/moderation";
import { ApiError } from "@/lib/api-error";
import { cachedRead, invalidateCacheTags } from "@/lib/cache/cache-service";
import { incrementPortfolioViewBuffer, readPortfolioViewDeltas } from "@/lib/cache/portfolio-views";
import { CacheTag, hashCachePart } from "@/lib/cache/tags";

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
  const deltas = await readPortfolioViewDeltas(entries.map((e) => e.id));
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
        viewCount: e.viewCount + (deltas.get(e.id) ?? 0),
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
    let previousSlug: string | null = null;
    const savedProfile = await getDatabase().transaction(async (tx) => {
      const [ownerRow] = await tx.select({ id: user.id, image: user.image }).from(user).where(eq(user.id, ownerId)).for("update");
      const [existing] = await tx.select({ id: creatorProfiles.id, slug: creatorProfiles.slug }).from(creatorProfiles)
        .where(eq(creatorProfiles.ownerUserId, ownerId)).for("update");
      previousSlug = existing?.slug ?? null;
      const [slugOwner] = await tx.select({ ownerUserId: creatorProfiles.ownerUserId }).from(creatorProfiles)
        .where(and(eq(creatorProfiles.slug, normalized.slug), existing ? ne(creatorProfiles.ownerUserId, ownerId) : undefined));
      if (slugOwner) throw new ApiError(409, "PORTFOLIO_SLUG_TAKEN", "portfolio.slugTaken");
      const [saved] = existing
        ? await tx.update(creatorProfiles).set({ ...normalized, updatedAt: new Date() })
          .where(eq(creatorProfiles.ownerUserId, ownerId)).returning({ id: creatorProfiles.id })
        : await tx.insert(creatorProfiles).values({ ...normalized, ownerUserId: ownerId }).returning({ id: creatorProfiles.id });
      return { id: saved!.id, ...normalized, avatarUrl: userAvatarUrl(ownerId, ownerRow?.image) };
    });
    const tagsToInvalidate = [CacheTag.portfolioCreator(normalized.slug)];
    if (previousSlug && previousSlug !== normalized.slug) {
      tagsToInvalidate.push(CacheTag.portfolioCreator(previousSlug));
    }
    await invalidateCacheTags(tagsToInvalidate, { revalidateNext: true });
    return savedProfile;
  } catch (error) {
    if (isUniqueConflict(error)) throw new ApiError(409, "PORTFOLIO_SLUG_TAKEN", "portfolio.slugTaken");
    throw error;
  }
}

export async function savePortfolioEntry(ownerId: string, universeId: string, input: z.infer<typeof entryInput>) {
  const title = publicText(input.title);
  const preview = publicText(input.preview);
  if (!title || !preview) throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  let creatorSlug = "";
  const result = await getDatabase().transaction(async (tx) => {
    const [project] = await tx.select({ id: universes.id }).from(universes).where(and(
      eq(universes.id, universeId), eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt), isNull(universes.archivedAt),
    )).for("update");
    if (!project) throw unavailable();
    const [profile] = await tx.select({ id: creatorProfiles.id, slug: creatorProfiles.slug, isPublic: creatorProfiles.isPublic })
      .from(creatorProfiles).where(eq(creatorProfiles.ownerUserId, ownerId)).for("update");
    if (!profile) throw new ApiError(409, "PORTFOLIO_PROFILE_REQUIRED", "portfolio.profileRequired");
    if (input.published && !profile.isPublic) throw new ApiError(409, "PORTFOLIO_PRIVATE", "portfolio.profilePrivate");
    creatorSlug = profile.slug;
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
  if (creatorSlug) {
    await invalidateCacheTags(
      [CacheTag.portfolioCreator(creatorSlug), CacheTag.portfolioEntry(creatorSlug, result.slug)],
      { revalidateNext: true },
    );
  }
  return result;
}

export async function unpublishPortfolioEntry(ownerId: string, universeId: string) {
  const db = getDatabase();
  const [entry] = await db.update(portfolioEntries).set({ published: false, updatedAt: new Date() })
    .from(universes).where(and(
      eq(portfolioEntries.universeId, universeId), eq(portfolioEntries.universeId, universes.id),
      eq(universes.ownerUserId, ownerId),
    )).returning({ id: portfolioEntries.id, slug: portfolioEntries.slug, profileId: portfolioEntries.profileId });
  if (!entry) throw unavailable();
  const [profile] = await db
    .select({ slug: creatorProfiles.slug })
    .from(creatorProfiles)
    .where(eq(creatorProfiles.id, entry.profileId))
    .limit(1);
  if (profile?.slug) {
    await invalidateCacheTags(
      [CacheTag.portfolioCreator(profile.slug), CacheTag.portfolioEntry(profile.slug, entry.slug)],
      { revalidateNext: true },
    );
  }
  return { id: entry.id, published: false };
}

type CachedPublicPortfolio = {
  profile: {
    id: string;
    ownerUserId: string;
    slug: string;
    displayName: string;
    bio: string;
    avatarUrl: string | null;
  };
  entries: Array<{
    id: string;
    universeId: string;
    slug: string;
    title: string;
    preview: string;
    coverAssetId: string | null;
    showcaseVideoAssetId: string | null;
    galleryAssetIds: string[] | null;
    category: string;
    tags: string[];
    featured: boolean;
    viewCount: number;
    updatedAtIso: string;
  }>;
  comments: Array<{
    body: string;
    createdAtIso: string;
    authorName: string;
    authorAvatarUrl: string | null;
  }>;
};

export async function publicPortfolio(slug: string, viewerId?: string) {
  const normalizedSlug = slug.trim().toLowerCase();
  const base = await cachedRead<CachedPublicPortfolio | null>({
    namespace: "portfolio",
    key: `creator:${normalizedSlug}`,
    tags: [CacheTag.portfolioCreator(normalizedSlug)],
    ttlSeconds: 120,
    staleSeconds: 45,
    l1TtlSeconds: 10,
    negativeTtlSeconds: 30,
    loader: async () => {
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
        .where(and(
          eq(creatorProfiles.slug, normalizedSlug),
          eq(creatorProfiles.isPublic, true),
          isNull(user.deletedAt),
          notActivelyBanned(creatorProfiles.ownerUserId),
        )).limit(1);
      if (!profile) return null;

      const [entries, comments] = await Promise.all([
        db.select({
          id: portfolioEntries.id,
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
          .orderBy(desc(portfolioComments.createdAt)).limit(100),
      ]);

      return {
        profile: {
          id: profile.id,
          ownerUserId: profile.ownerUserId,
          slug: profile.slug,
          displayName: profile.displayName,
          bio: profile.bio,
          avatarUrl: userAvatarUrl(profile.ownerUserId, profile.ownerImage),
        },
        entries: entries.map((e) => ({
          ...e,
          tags: e.tags ?? [],
          updatedAtIso: e.updatedAt.toISOString(),
        })),
        comments: comments.map((c) => ({
          body: c.body,
          createdAtIso: c.createdAt.toISOString(),
          authorName: c.authorName ?? "Creator",
          authorAvatarUrl: c.authorId ? userAvatarUrl(c.authorId, c.authorImage) : null,
        })),
      };
    },
  });

  if (!base) return null;

  const isOwner = Boolean(viewerId && base.profile.ownerUserId === viewerId);
  const deltas = await readPortfolioViewDeltas(base.entries.map((e) => e.id));

  return {
    profile: {
      id: base.profile.id,
      slug: base.profile.slug,
      displayName: base.profile.displayName,
      bio: base.profile.bio,
      avatarUrl: base.profile.avatarUrl,
    },
    isOwner,
    entries: base.entries.map(({ id, universeId, updatedAtIso, ...e }) => ({
      ...e,
      viewCount: e.viewCount + (deltas.get(id) ?? 0),
      updatedAt: new Date(updatedAtIso),
      ownerUniverseId: isOwner ? universeId : null,
      coverUrl: e.coverAssetId ? publicPortfolioMediaUrl(base.profile.slug, e.slug, e.coverAssetId) : null,
      showcaseVideoUrl: e.showcaseVideoAssetId ? publicPortfolioMediaUrl(base.profile.slug, e.slug, e.showcaseVideoAssetId) : null,
      galleryUrls: (e.galleryAssetIds ?? []).map((gid) => publicPortfolioMediaUrl(base.profile.slug, e.slug, gid)),
    })),
    comments: base.comments.map((c) => ({
      body: c.body,
      createdAt: new Date(c.createdAtIso),
      authorName: c.authorName,
      authorAvatarUrl: c.authorAvatarUrl,
    })),
  };
}

type CachedPublicPortfolioEntry = {
  profile: {
    id: string;
    ownerUserId: string;
    slug: string;
    displayName: string;
    bio: string;
    avatarUrl: string | null;
  };
  universeId: string;
  entry: {
    id: string;
    slug: string;
    title: string;
    preview: string;
    coverAssetId: string | null;
    showcaseVideoAssetId: string | null;
    galleryAssetIds: string[];
    category: string;
    tags: string[];
    featured: boolean;
    viewCount: number;
    updatedAtIso: string;
  };
  otherEntries: Array<{
    id: string;
    slug: string;
    title: string;
    preview: string;
    coverAssetId: string | null;
    showcaseVideoAssetId: string | null;
    category: string;
    viewCount: number;
    updatedAtIso: string;
  }>;
  comments: Array<{
    body: string;
    createdAtIso: string;
    authorName: string;
    authorAvatarUrl: string | null;
  }>;
};

export async function publicPortfolioEntry(creatorSlug: string, projectSlug: string, viewerId?: string) {
  const normalizedCreator = creatorSlug.trim().toLowerCase();
  const normalizedProject = projectSlug.trim().toLowerCase();
  const base = await cachedRead<CachedPublicPortfolioEntry | null>({
    namespace: "portfolio",
    key: `entry:${hashCachePart(`${normalizedCreator}:${normalizedProject}`)}`,
    tags: [
      CacheTag.portfolioCreator(normalizedCreator),
      CacheTag.portfolioEntry(normalizedCreator, normalizedProject),
    ],
    ttlSeconds: 120,
    staleSeconds: 45,
    l1TtlSeconds: 10,
    negativeTtlSeconds: 30,
    loader: async () => {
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
          eq(creatorProfiles.slug, normalizedCreator),
          eq(creatorProfiles.isPublic, true),
          eq(portfolioEntries.slug, normalizedProject),
          eq(portfolioEntries.published, true),
          isNull(universes.deletedAt),
          isNull(universes.archivedAt),
          isNull(user.deletedAt),
          notActivelyBanned(creatorProfiles.ownerUserId),
        ))
        .limit(1);
      if (!row) return null;

      const [otherRows, comments] = await Promise.all([
        db
          .select({
            id: portfolioEntries.id,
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
          .limit(100),
      ]);

      return {
        profile: {
          id: row.profileId,
          ownerUserId: row.ownerUserId,
          slug: row.profileSlug,
          displayName: row.displayName,
          bio: row.bio,
          avatarUrl: userAvatarUrl(row.ownerUserId, row.ownerImage),
        },
        universeId: row.universeId,
        entry: {
          id: row.entryId,
          slug: row.entrySlug,
          title: row.title,
          preview: row.preview,
          coverAssetId: row.coverAssetId,
          showcaseVideoAssetId: row.showcaseVideoAssetId,
          galleryAssetIds: row.galleryAssetIds ?? [],
          category: row.category,
          tags: row.tags ?? [],
          featured: row.featured,
          viewCount: row.viewCount,
          updatedAtIso: row.updatedAt.toISOString(),
        },
        otherEntries: otherRows.map((item) => ({
          id: item.id,
          slug: item.slug,
          title: item.title,
          preview: item.preview,
          coverAssetId: item.coverAssetId,
          showcaseVideoAssetId: item.showcaseVideoAssetId,
          category: item.category,
          viewCount: item.viewCount,
          updatedAtIso: item.updatedAt.toISOString(),
        })),
        comments: comments.map((c) => ({
          body: c.body,
          createdAtIso: c.createdAt.toISOString(),
          authorName: c.authorName ?? "Creator",
          authorAvatarUrl: c.authorId ? userAvatarUrl(c.authorId, c.authorImage) : null,
        })),
      };
    },
  });

  if (!base) return null;

  const isOwner = Boolean(viewerId && base.profile.ownerUserId === viewerId);
  let incrementedDirectlyInDb = false;
  if (!isOwner) {
    const buffered = await incrementPortfolioViewBuffer(base.entry.id);
    if (!buffered) {
      incrementedDirectlyInDb = true;
      await getDatabase()
        .update(portfolioEntries)
        .set({ viewCount: sql`${portfolioEntries.viewCount} + 1` })
        .where(eq(portfolioEntries.id, base.entry.id))
        .catch(() => undefined);
    }
  }

  const deltas = await readPortfolioViewDeltas([base.entry.id, ...base.otherEntries.map((o) => o.id)]);
  const entryViewCount =
    base.entry.viewCount + (deltas.get(base.entry.id) ?? 0) + (incrementedDirectlyInDb ? 1 : 0);

  return {
    profile: {
      id: base.profile.id,
      slug: base.profile.slug,
      displayName: base.profile.displayName,
      bio: base.profile.bio,
      avatarUrl: base.profile.avatarUrl,
    },
    isOwner,
    ownerUniverseId: isOwner ? base.universeId : null,
    entry: {
      id: base.entry.id,
      slug: base.entry.slug,
      title: base.entry.title,
      preview: base.entry.preview,
      category: base.entry.category,
      tags: base.entry.tags,
      featured: base.entry.featured,
      viewCount: entryViewCount,
      updatedAt: new Date(base.entry.updatedAtIso),
      coverUrl: base.entry.coverAssetId ? publicPortfolioMediaUrl(base.profile.slug, base.entry.slug, base.entry.coverAssetId) : null,
      showcaseVideoUrl: base.entry.showcaseVideoAssetId ? publicPortfolioMediaUrl(base.profile.slug, base.entry.slug, base.entry.showcaseVideoAssetId) : null,
      galleryUrls: base.entry.galleryAssetIds.map((gid) => publicPortfolioMediaUrl(base.profile.slug, base.entry.slug, gid)),
    },
    otherEntries: base.otherEntries.map((item) => ({
      slug: item.slug,
      title: item.title,
      preview: item.preview,
      category: item.category,
      viewCount: item.viewCount + (deltas.get(item.id) ?? 0),
      updatedAt: new Date(item.updatedAtIso),
      coverUrl: item.coverAssetId ? publicPortfolioMediaUrl(base.profile.slug, item.slug, item.coverAssetId) : null,
      hasVideo: Boolean(item.showcaseVideoAssetId),
    })),
    comments: base.comments.map((c) => ({
      body: c.body,
      createdAt: new Date(c.createdAtIso),
      authorName: c.authorName,
      authorAvatarUrl: c.authorAvatarUrl,
    })),
  };
}

/**
 * Strictly authorizes streaming of an explicitly published opt-in portfolio media asset.
 * Private unpublished assets NEVER pass this check.
 */
export async function readPublicPortfolioMedia(creatorSlug: string, entrySlug: string, assetId: string) {
  const normalizedCreator = creatorSlug.trim().toLowerCase();
  const normalizedEntry = entrySlug.trim().toLowerCase();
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
    .innerJoin(user, eq(user.id, creatorProfiles.ownerUserId))
    .innerJoin(universes, eq(portfolioEntries.universeId, universes.id))
    .where(and(
      eq(creatorProfiles.slug, normalizedCreator),
      eq(creatorProfiles.isPublic, true),
      eq(portfolioEntries.slug, normalizedEntry),
      eq(portfolioEntries.published, true),
      isNull(user.deletedAt),
      isNull(universes.deletedAt),
      isNull(universes.archivedAt),
      notActivelyBanned(creatorProfiles.ownerUserId),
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
  const normalizedSlug = slug.trim().toLowerCase();
  const [profile] = await getDatabase().select({ id: creatorProfiles.id, ownerUserId: creatorProfiles.ownerUserId }).from(creatorProfiles)
    .innerJoin(user, eq(user.id, creatorProfiles.ownerUserId))
    .where(and(
      eq(creatorProfiles.slug, normalizedSlug),
      eq(creatorProfiles.isPublic, true),
      isNull(user.deletedAt),
      notActivelyBanned(creatorProfiles.ownerUserId),
    )).limit(1);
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
  let commentProfileSlug: string | null = null;
  const moderated = await db.transaction(async (tx) => {
    const item = input.kind === "comment"
      ? (await tx.update(portfolioComments).set({ status: input.status, reviewedAt: now }).where(and(
        eq(portfolioComments.id, input.id), eq(portfolioComments.status, "pending"),
      )).returning({ id: portfolioComments.id, status: portfolioComments.status, profileId: portfolioComments.profileId }))[0]
      : (await tx.update(portfolioReports).set({ status: input.status, reviewedAt: now }).where(and(
        eq(portfolioReports.id, input.id), eq(portfolioReports.status, "pending"),
      )).returning({ id: portfolioReports.id, status: portfolioReports.status }))[0];
    if (item) {
      if (input.kind === "comment" && "profileId" in item && typeof item.profileId === "string") {
        const [profile] = await tx
          .select({ slug: creatorProfiles.slug })
          .from(creatorProfiles)
          .where(eq(creatorProfiles.id, item.profileId))
          .limit(1);
        commentProfileSlug = profile?.slug ?? null;
      }
      await tx.insert(auditLogs).values({ actorUserId: actorId ?? null, action: `portfolio.${input.kind}.${input.status}`,
        entityType: `portfolio_${input.kind}`, entityId: item.id, details: { status: item.status } });
      return { id: item.id, status: item.status };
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
  if (commentProfileSlug) {
    await invalidateCacheTags([CacheTag.portfolioCreator(commentProfileSlug)], { revalidateNext: true });
  }
  return moderated;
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

export async function portfolioModerationQueuePage(options: { commentsPage?: number; reportsPage?: number; limit?: number } = {}) {
  const db = getDatabase();
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const [[{ value: commentsTotal = 0 } = { value: 0 }], [{ value: reportsTotal = 0 } = { value: 0 }]] = await Promise.all([
    db.select({ value: count() }).from(portfolioComments).where(eq(portfolioComments.status, "pending")),
    db.select({ value: count() }).from(portfolioReports).where(eq(portfolioReports.status, "pending")),
  ]);
  const commentsTotalPages = Math.max(1, Math.ceil(commentsTotal / limit));
  const reportsTotalPages = Math.max(1, Math.ceil(reportsTotal / limit));
  const commentsPage = Math.min(Math.max(1, options.commentsPage ?? 1), commentsTotalPages);
  const reportsPage = Math.min(Math.max(1, options.reportsPage ?? 1), reportsTotalPages);
  const [comments, reports] = await Promise.all([
    db.select({ id: portfolioComments.id, body: portfolioComments.body, createdAt: portfolioComments.createdAt,
      slug: creatorProfiles.slug, displayName: creatorProfiles.displayName })
      .from(portfolioComments).innerJoin(creatorProfiles, eq(portfolioComments.profileId, creatorProfiles.id))
      .where(eq(portfolioComments.status, "pending"))
      .orderBy(asc(portfolioComments.createdAt), asc(portfolioComments.id))
      .limit(limit)
      .offset((commentsPage - 1) * limit),
    db.select({ id: portfolioReports.id, reason: portfolioReports.reason, details: portfolioReports.details,
      createdAt: portfolioReports.createdAt, slug: creatorProfiles.slug, displayName: creatorProfiles.displayName })
      .from(portfolioReports).innerJoin(creatorProfiles, eq(portfolioReports.profileId, creatorProfiles.id))
      .where(eq(portfolioReports.status, "pending"))
      .orderBy(asc(portfolioReports.createdAt), asc(portfolioReports.id))
      .limit(limit)
      .offset((reportsPage - 1) * limit),
  ]);
  return {
    comments,
    commentsPagination: { page: commentsPage, pageSize: limit, total: commentsTotal, totalPages: commentsTotalPages },
    reports,
    reportsPagination: { page: reportsPage, pageSize: limit, total: reportsTotal, totalPages: reportsTotalPages },
  };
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
    isNull(user.deletedAt),
    isNull(universes.deletedAt),
    isNull(universes.archivedAt),
    notActivelyBanned(creatorProfiles.ownerUserId),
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
    .innerJoin(user, eq(user.id, creatorProfiles.ownerUserId))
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
      .innerJoin(user, eq(user.id, creatorProfiles.ownerUserId))
      .innerJoin(universes, eq(portfolioEntries.universeId, universes.id))
      .where(where)
      .orderBy(desc(portfolioEntries.featured), desc(portfolioEntries.updatedAt), desc(portfolioEntries.id))
      .limit(safePageSize)
      .offset(offset)
    : [];
  const deltas = await readPortfolioViewDeltas(rawItems.map((item) => item.id));
  const items: PublishedPortfolioItem[] = rawItems.map(({ ownerUserId, ownerImage, coverAssetId, galleryAssetIds, showcaseVideoAssetId, ...item }) => {
    const thumbAssetId = coverAssetId ?? galleryAssetIds?.[0] ?? null;
    return {
      ...item,
      viewCount: item.viewCount + (deltas.get(item.id) ?? 0),
      tags: item.tags ?? [],
      coverUrl: thumbAssetId ? publicPortfolioMediaUrl(item.creatorSlug, item.slug, thumbAssetId) : null,
      hasShowcaseVideo: Boolean(showcaseVideoAssetId),
      creatorAvatarUrl: userAvatarUrl(ownerUserId, ownerImage),
    };
  });

  return { items, total, page: safePage, pageSize: safePageSize, totalPages };
}
