import "server-only";
import { getDatabase } from "@/db/client";
import { getGenerationProviderMode } from "@/lib/config";
import { mediaIndex } from "@/modules/asset/service";
import { computeAiCapabilityFlags } from "@/modules/generation/provider-availability";
import { listModels } from "@/modules/generation/service";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { listReferences } from "@/modules/story/references";
import { listStories } from "@/modules/story/service";
import { productionUsage } from "@/modules/story/usage";
import { normalizeCreativeConfig } from "@/modules/universe/creative-config";
import { ownedUniverse } from "./owned-universe";

export async function referenceData(id: string) {
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  const [refs, stories, assets, usage, plan, activeModels] = await Promise.all([
    listReferences(ownerId, id), listStories(ownerId, id), mediaIndex(ownerId, id), productionUsage(ownerId, id),
    getDatabase().transaction((tx) => readEffectivePlan(tx, universe.ownerUserId)),
    listModels(getDatabase()),
  ]);
  const provider = getGenerationProviderMode() === "live" ? "live" as const : "mock" as const;
  return {
    ownerId,
    path,
    isOwner: role === "owner",
    editable: role !== "reviewer" && !universe.archivedAt,
    universeRevision: universe.revision,
    creativeConfig: normalizeCreativeConfig(universe.creativeConfig),
    refs,
    usage,
    plan: { code: plan.code, limits: plan.limits },
    provider,
    aiCapabilities: computeAiCapabilityFlags(activeModels),
    stories: stories.map((s) => ({ value: s.id, label: (s.season ? `S${s.season} E${s.episode} · ` : "") + s.title })),
    images: assets.filter((asset) => asset.approvedAt && !asset.archivedAt && asset.assetType === "image")
      .map((asset) => ({ value: asset.id, label: asset.title || asset.originalName || asset.id })),
    videos: assets.filter((asset) => asset.approvedAt && !asset.archivedAt && asset.assetType === "video")
      .map((asset) => ({ value: asset.id, label: asset.title || asset.originalName || asset.id })),
  };
}

export type ReferenceData = Awaited<ReturnType<typeof referenceData>>;
export type Person = ReferenceData["refs"]["characters"][number];
export type Place = ReferenceData["refs"]["locations"][number];
export type Usage = ReferenceData["usage"];
