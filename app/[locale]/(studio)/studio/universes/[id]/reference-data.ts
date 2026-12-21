import "server-only";
import { mediaIndex } from "@/modules/asset/service";
import { listReferences } from "@/modules/story/references";
import { listStories } from "@/modules/story/service";
import { productionUsage } from "@/modules/story/usage";
import { ownedUniverse } from "./owned-universe";

export async function referenceData(id: string) {
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  const [refs, stories, assets, usage] = await Promise.all([
    listReferences(ownerId, id), listStories(ownerId, id), mediaIndex(ownerId, id), productionUsage(ownerId, id),
  ]);
  return {
    ownerId, path, editable: role !== "reviewer" && !universe.archivedAt, refs, usage,
    stories: stories.map((s) => ({ value: s.id, label: (s.season ? `S${s.season} E${s.episode} · ` : "") + s.title })),
    images: assets.filter((asset) => asset.approvedAt && !asset.archivedAt && asset.assetType === "image")
      .map((asset) => ({ value: asset.id, label: asset.title || asset.originalName || asset.id })),
  };
}

export type ReferenceData = Awaited<ReturnType<typeof referenceData>>;
export type Person = ReferenceData["refs"]["characters"][number];
export type Place = ReferenceData["refs"]["locations"][number];
export type Usage = ReferenceData["usage"];
