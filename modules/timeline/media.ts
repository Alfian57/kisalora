import "server-only";
import { and, eq, inArray, isNull, isNotNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { assetDependencies, storedImages } from "@/db/schema";
import { browseAssets } from "@/modules/asset/service";
import { assetQuery } from "@/modules/asset/library";
import { getStory } from "@/modules/story/service";
import { getUniverse } from "@/modules/universe/service";
import type { Media } from "./assembly";

const fields = {
  id: storedImages.id, assetType: storedImages.assetType, durationMs: storedImages.durationMs,
  title: storedImages.title, originalName: storedImages.originalName, renderSource: storedImages.renderSource, parentAssetId: storedImages.parentAssetId,
};

function toMedia(row: Pick<typeof storedImages.$inferSelect, keyof typeof fields>): Media {
  return { id: row.id, type: row.assetType, name: row.title || row.originalName || row.id,
    mock: row.renderSource === "mock", durationMs: row.durationMs, parentAssetId: row.parentAssetId };
}

export async function listMedia(actorId: string, storyId: string, cursor?: string | null,
  filter: { q?: string; type?: Media["type"]; ids?: string[]; page?: number } = {}) {
  const { universeId } = await getStory(actorId, storyId);
  if (filter.ids?.length) {
    const items = await referencedMedia(actorId, universeId, new Set(filter.ids));
    return { items, nextCursor: null, total: items.length, page: 1, totalPages: 1, limit: items.length || 80 };
  }
  const page = await browseAssets(actorId, universeId, assetQuery.parse({
    limit: 24,
    q: filter.q,
    type: filter.type,
    cursor: cursor ?? undefined,
    page: filter.page,
  }));
  return {
    items: await withEmbeddedAudio(universeId, page.items.map(toMedia)),
    nextCursor: page.nextCursor,
    total: page.total,
    page: page.page,
    totalPages: page.totalPages,
    limit: page.limit,
  };
}

export async function referencedMedia(actorId: string, universeId: string, ids: Set<string>) {
  if (!ids.size) return [];
  const project = await getUniverse(actorId, universeId);
  const rows = await getDatabase().select(fields).from(storedImages).where(and(
    eq(storedImages.ownerUserId, project.ownerUserId), eq(storedImages.universeId, universeId),
    isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt), inArray(storedImages.id, [...ids]),
  ));
  return withEmbeddedAudio(universeId, rows.map(toMedia));
}

async function withEmbeddedAudio(universeId: string, items: Media[]) {
  const ids = items.filter((item) => item.type === "video").map((item) => item.id);
  if (!ids.length) return items;
  const edges = await getDatabase().select({ target: assetDependencies.targetAssetId, source: assetDependencies.sourceAssetId })
    .from(assetDependencies).where(and(eq(assetDependencies.universeId, universeId),
      eq(assetDependencies.relation, "audio_to_lipsync"), inArray(assetDependencies.targetAssetId, ids)));
  const byVideo = Map.groupBy(edges, (edge) => edge.target);
  return items.map((item) => ({ ...item, embeddedAudioIds: byVideo.get(item.id)?.map((edge) => edge.source) }));
}
