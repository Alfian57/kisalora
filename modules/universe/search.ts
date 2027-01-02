import "server-only";
import { and, desc, eq, ilike, isNotNull, isNull, or, sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import {
  characters,
  characterVersions,
  locations,
  scenes,
  stories,
  storedImages,
  universes,
  worldRecords,
  worldRecordVersions,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { universeAccessCondition } from "./service";

export type UniverseSearchItem = {
  id: string;
  entityType: "character" | "place" | "world" | "story" | "scene" | "asset";
  title: string;
  subtitle: string;
  href: string;
  imageId: string | null;
};

export type UniverseSearchResult = {
  query: string;
  characters: UniverseSearchItem[];
  places: UniverseSearchItem[];
  world: UniverseSearchItem[];
  stories: UniverseSearchItem[];
  assets: UniverseSearchItem[];
};

export async function searchUniverseEntities(
  actorId: string,
  universeId: string,
  locale: string,
  rawQuery: string,
): Promise<UniverseSearchResult> {
  const db = getDatabase();
  const [project] = await db
    .select({ id: universes.id })
    .from(universes)
    .where(and(eq(universes.id, universeId), universeAccessCondition(actorId), isNull(universes.deletedAt)))
    .limit(1);
  if (!project) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }

  const query = rawQuery.trim();
  const pattern = query ? `%${query.replace(/[\\%_]/g, "\\$&")}%` : null;
  const basePath = `/${locale}/studio/universes/${universeId}`;

  const [charRows, placeRows, worldRows, storyRows, sceneRows, assetRows] = await Promise.all([
    db
      .select({
        id: characters.id,
        name: characters.name,
        imageId: characterVersions.imageId,
        profile: characterVersions.profile,
      })
      .from(characters)
      .leftJoin(characterVersions, eq(characterVersions.id, characters.activeVersionId))
      .where(and(
        eq(characters.universeId, universeId),
        pattern ? ilike(characters.name, pattern) : undefined,
      ))
      .orderBy(desc(characters.createdAt))
      .limit(8),

    db
      .select({
        id: locations.id,
        name: locations.name,
        placeProfile: locations.placeProfile,
      })
      .from(locations)
      .where(and(
        eq(locations.universeId, universeId),
        pattern ? ilike(locations.name, pattern) : undefined,
      ))
      .orderBy(desc(locations.createdAt))
      .limit(8),

    db
      .select({
        id: worldRecords.id,
        kind: worldRecords.kind,
        title: worldRecordVersions.title,
        referenceId: worldRecordVersions.referenceId,
      })
      .from(worldRecords)
      .innerJoin(
        worldRecordVersions,
        and(
          eq(worldRecordVersions.recordId, worldRecords.id),
          eq(worldRecordVersions.version, worldRecords.activeVersion),
        ),
      )
      .where(and(
        eq(worldRecords.universeId, universeId),
        isNull(worldRecords.archivedAt),
        pattern
          ? or(ilike(worldRecordVersions.title, pattern), ilike(worldRecords.kind, pattern))
          : undefined,
      ))
      .orderBy(desc(worldRecords.createdAt))
      .limit(8),

    db
      .select({
        id: stories.id,
        title: stories.title,
        season: stories.season,
        episode: stories.episode,
      })
      .from(stories)
      .where(and(
        eq(stories.universeId, universeId),
        isNull(stories.deletedAt),
        pattern ? ilike(stories.title, pattern) : undefined,
      ))
      .orderBy(desc(stories.updatedAt))
      .limit(6),

    pattern
      ? db
          .select({
            id: scenes.id,
            title: scenes.title,
            storyId: stories.id,
            storyTitle: stories.title,
          })
          .from(scenes)
          .innerJoin(stories, eq(stories.id, scenes.storyId))
          .where(and(
            eq(stories.universeId, universeId),
            isNull(stories.deletedAt),
            isNull(scenes.deletedAt),
            ilike(scenes.title, pattern),
          ))
          .orderBy(desc(scenes.createdAt))
          .limit(6)
      : Promise.resolve([]),

    db
      .select({
        id: storedImages.id,
        title: storedImages.title,
        originalName: storedImages.originalName,
        assetType: storedImages.assetType,
      })
      .from(storedImages)
      .where(and(
        eq(storedImages.universeId, universeId),
        isNotNull(storedImages.readyAt),
        isNull(storedImages.archivedAt),
        sql`NOT (coalesce(${storedImages.tags}, '[]'::jsonb) @> '["inpaint-mask"]'::jsonb)`,
        pattern
          ? or(ilike(storedImages.title, pattern), ilike(storedImages.originalName, pattern))
          : undefined,
      ))
      .orderBy(desc(storedImages.createdAt))
      .limit(6),
  ]);

  const seenChars = new Map<string, UniverseSearchItem>();
  for (const row of charRows) {
    if (seenChars.has(row.id)) continue;
    const role = typeof row.profile?.role === "string" ? row.profile.role : "";
    seenChars.set(row.id, {
      id: row.id,
      entityType: "character",
      title: row.name,
      subtitle: role,
      href: `${basePath}/characters?character=${row.id}`,
      imageId: row.imageId ?? null,
    });
  }

  const placeItems: UniverseSearchItem[] = placeRows.slice(0, 6).map((row) => ({
    id: row.id,
    entityType: "place",
    title: row.name,
    subtitle: typeof row.placeProfile?.placeType === "string" ? row.placeProfile.placeType : "",
    href: `${basePath}/places?place=${row.id}`,
    imageId: null,
  }));

  const worldItems: UniverseSearchItem[] = worldRows.slice(0, 6).map((row) => ({
    id: row.id,
    entityType: "world",
    title: row.title,
    subtitle: row.kind,
    href: `${basePath}/world?record=${row.id}`,
    imageId: row.referenceId ?? null,
  }));

  const storyItems: UniverseSearchItem[] = [
    ...storyRows.map((row): UniverseSearchItem => ({
      id: row.id,
      entityType: "story",
      title: row.title,
      subtitle: row.season && row.episode ? `S${row.season} E${row.episode}` : "",
      href: `${basePath}/stories/${row.id}`,
      imageId: null,
    })),
    ...sceneRows.map((row): UniverseSearchItem => ({
      id: row.id,
      entityType: "scene",
      title: row.title,
      subtitle: row.storyTitle,
      href: `${basePath}/stories/${row.storyId}?scene=${row.id}`,
      imageId: null,
    })),
  ].slice(0, 8);

  const assetItems: UniverseSearchItem[] = assetRows.map((row) => ({
    id: row.id,
    entityType: "asset",
    title: row.title || row.originalName || row.id,
    subtitle: row.assetType,
    href: `${basePath}/assets?asset=${row.id}`,
    imageId: row.assetType === "image" ? row.id : null,
  }));

  return {
    query,
    characters: Array.from(seenChars.values()).slice(0, 6),
    places: placeItems,
    world: worldItems,
    stories: storyItems,
    assets: assetItems,
  };
}
