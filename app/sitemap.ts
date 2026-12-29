import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { and, desc, eq, isNull, max } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { creatorProfiles, portfolioEntries, universes } from "@/db/schema";
import { notActivelyBanned } from "@/modules/account/moderation";
import { routing } from "@/i18n/routing";
import { getSiteOrigin, STATIC_MARKETING_PATHS } from "@/lib/seo";

type PublicCreatorSitemapRow = {
  slug: string;
  lastModified: Date;
};

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

async function listPublicCreatorSlugs(): Promise<PublicCreatorSitemapRow[]> {
  if (!process.env.DATABASE_URL?.trim()) {
    return [];
  }

  try {
    const db = getDatabase();
    const rows = await db
      .select({
        slug: creatorProfiles.slug,
        profileUpdatedAt: creatorProfiles.updatedAt,
        latestEntryUpdatedAt: max(portfolioEntries.updatedAt),
      })
      .from(creatorProfiles)
      .innerJoin(portfolioEntries, eq(portfolioEntries.profileId, creatorProfiles.id))
      .innerJoin(universes, eq(portfolioEntries.universeId, universes.id))
      .where(
        and(
          eq(creatorProfiles.isPublic, true),
          eq(portfolioEntries.published, true),
          isNull(universes.deletedAt),
          isNull(universes.archivedAt),
          notActivelyBanned(creatorProfiles.ownerUserId),
        ),
      )
      .groupBy(creatorProfiles.id, creatorProfiles.slug, creatorProfiles.updatedAt)
      .orderBy(desc(max(portfolioEntries.updatedAt)))
      .limit(5000);

    return rows.map((row) => {
      const profileDate = toDate(row.profileUpdatedAt);
      const entryDate = toDate(row.latestEntryUpdatedAt);
      const lastModified =
        profileDate && entryDate
          ? entryDate.getTime() > profileDate.getTime()
            ? entryDate
            : profileDate
          : entryDate ?? profileDate ?? new Date();
      return {
        slug: row.slug,
        lastModified,
      };
    });
  } catch {
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const origin = getSiteOrigin();
  const entries: MetadataRoute.Sitemap = [];

  for (const path of STATIC_MARKETING_PATHS) {
    const languages = {
      en: `${origin}/en${path}`,
      id: `${origin}/id${path}`,
      "x-default": `${origin}/en${path}`,
    };
    const changeFrequency =
      path === "" ? "weekly" : path === "/about" || path === "/support" ? "monthly" : "yearly";
    const priority =
      path === "" ? 1.0 : path === "/about" || path === "/support" ? 0.8 : 0.4;

    for (const locale of routing.locales) {
      entries.push({
        url: `${origin}/${locale}${path}`,
        changeFrequency,
        priority,
        alternates: { languages },
      });
    }
  }

  const creators = await listPublicCreatorSlugs();
  for (const creator of creators) {
    const path = `/creators/${creator.slug}`;
    const languages = {
      en: `${origin}/en${path}`,
      id: `${origin}/id${path}`,
      "x-default": `${origin}/en${path}`,
    };

    for (const locale of routing.locales) {
      entries.push({
        url: `${origin}/${locale}${path}`,
        lastModified: creator.lastModified,
        changeFrequency: "weekly",
        priority: 0.7,
        alternates: { languages },
      });
    }
  }

  return entries;
}
