import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getDatabase } from "@/db/client";
import { parsePageParam } from "@/lib/pagination";
import { mediaIndex } from "@/modules/asset/service";
import { getGenerationWorkspaceStatus, listJobs } from "@/modules/generation/service";
import { listReferences } from "@/modules/story/references";
import { listCharacterRelationships } from "@/modules/story/relationships";
import { listStories } from "@/modules/story/service";
import { normalizeCreativeConfig } from "@/modules/universe/creative-config";
import { listVoiceProfiles } from "@/modules/voice/service";
import { listWorldRecords } from "@/modules/world/service";
import { ownedUniverse } from "../owned-universe";
import { CreativeWorkspaceSkeleton } from "../workspace-skeleton";
import { AiStudioWorkspace } from "./ai-studio-workspace";

export const instant = false;

export default async function AiStudioPage({
  params,
  searchParams,
}: PageProps<"/[locale]/studio/universes/[id]/ai">) {
  const [{ id }, search, st] = await Promise.all([params, searchParams, getTranslations("studio")]);
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  if (role !== "owner") notFound();
  const editable = !universe.archivedAt;

  const jobsPage = parsePageParam(search.jobsPage, 1);
  const [status, refs, world, relationships, stories, assets, jobsPageResult, voiceData] = await Promise.all([
    getGenerationWorkspaceStatus(getDatabase(), ownerId, id),
    listReferences(ownerId, id),
    listWorldRecords(ownerId, id),
    listCharacterRelationships(ownerId, id),
    listStories(ownerId, id),
    mediaIndex(ownerId, id),
    listJobs(getDatabase(), ownerId, { universeId: id, page: jobsPage, limit: 12 }),
    listVoiceProfiles(ownerId, id),
  ]);
  const voiceOptions: Array<{ id: string; label: string; group: "project" | "curated" }> = [
    ...voiceData.items.flatMap((profile) => {
      const activeVer =
        profile.versions.find((v) => v.id === profile.activeVersionId) ?? profile.versions[0];
      if (!activeVer) return [];
      return [{ id: activeVer.providerVoiceId, label: `${profile.name} (${activeVer.providerVoiceId})`, group: "project" as const }];
    }),
    ...voiceData.catalog.map((preset) => ({
      id: preset.providerVoiceId,
      label: `${preset.name} · ${preset.tone}`,
      group: "curated" as const,
    })),
  ];
  const creativeConfig = normalizeCreativeConfig(universe.creativeConfig);

  const selectedCharVersions = new Map<string, typeof refs.characters[number]>();
  for (const character of refs.characters.filter((item) => item.approvedAt)) {
    const current = selectedCharVersions.get(character.id);
    const requested = character.id === search.character && character.versionId === search.characterVersion;
    if (!current || requested || (current.versionId !== search.characterVersion &&
      (character.versionId === character.activeVersionId || (current.versionId !== current.activeVersionId && character.version > current.version)))) {
      selectedCharVersions.set(character.id, character);
    }
  }
  const approvedChars = Array.from(selectedCharVersions.values()).map((c) => ({
    id: c.id, versionId: c.versionId, name: c.name, subtitle: c.profile.role ?? "",
    imageId: c.imageId, summary: [c.appearance, c.identity].filter(Boolean).join(" · ").slice(0, 240),
  }));

  const selectedPlaceVersions = new Map<string, typeof refs.locations[number]>();
  for (const place of refs.locations.filter((item) => item.approvedAt)) {
    const current = selectedPlaceVersions.get(place.id);
    if (!current || place.versionId === search.placeVersion ||
      (current.versionId !== search.placeVersion && place.version > current.version)) selectedPlaceVersions.set(place.id, place);
  }
  const approvedPlaces = Array.from(selectedPlaceVersions.values()).map((l) => ({
    id: l.id,
    versionId: l.versionId,
    name: l.name,
    subtitle: l.details.region ?? "",
    imageId: l.imageId,
    summary: [l.description, l.placeProfile.atmosphere].filter(Boolean).join(" · ").slice(0, 240),
  }));

  const styleRecord = world.find((row) => row.kind === "style" && !row.archivedAt);
  const worldStyleTitle = styleRecord?.versions[0]?.title ?? "";
  const worldStyle = styleRecord?.versions[0]?.description || creativeConfig.visualStyleDirective || "";

  const worldEntries = world
    .filter((row) => !row.archivedAt && row.kind !== "style")
    .map((row) => {
      const latestVer = row.versions[0];
      return {
        id: row.id,
        versionId: latestVer?.id ?? row.id,
        name: latestVer?.title ?? row.kind,
        subtitle: row.kind,
        imageId: latestVer?.referenceId ?? null,
        summary: [latestVer?.description, row.profile.overview].filter(Boolean).join(" · ").slice(0, 240),
      };
    });

  const charNameMap = new Map(refs.characters.map((c) => [c.id, c.name]));
  const relationshipSnippets = relationships.map((rel) => ({
    id: rel.id,
    label: `${charNameMap.get(rel.sourceCharacterId) ?? "?"} ${rel.direction === "mutual" ? "↔" : "→"} ${charNameMap.get(rel.targetCharacterId) ?? "?"}`,
    summary: [rel.label, rel.description].filter(Boolean).join(" · ").slice(0, 220),
  }));

  const images = assets
    .filter((asset) => asset.approvedAt && !asset.archivedAt && asset.assetType === "image")
    .map((asset) => ({ id: asset.id, title: asset.title || asset.originalName || asset.id }));
  const videos = assets
    .filter((asset) => !asset.archivedAt && asset.assetType === "video")
    .map((asset) => ({ id: asset.id, title: asset.title || asset.originalName || asset.id }));
  const audios = assets
    .filter((asset) => !asset.archivedAt && asset.assetType === "audio")
    .map((asset) => ({ id: asset.id, title: asset.title || asset.originalName || asset.id }));
  const approvedImageSet = new Set(images.map((i) => i.id));

  // Preload entity context when deep-linked via ?character=&place=&record=
  const preloadedSnippets: string[] = [];
  const preloadedRefs: string[] = [];
  const addPreloadedRef = (imgId?: string | null) => {
    if (imgId && approvedImageSet.has(imgId) && !preloadedRefs.includes(imgId)) preloadedRefs.push(imgId);
  };
  if (typeof search.character === "string") {
    const ch = approvedChars.find((c) => c.id === search.character);
    if (ch) {
      preloadedSnippets.push(ch.summary ? `${ch.name}: ${ch.summary}` : ch.name);
      addPreloadedRef(ch.imageId);
    }
  }
  if (typeof search.place === "string") {
    const pl = approvedPlaces.find((p) => p.id === search.place);
    if (pl) {
      preloadedSnippets.push(pl.summary ? `${pl.name}: ${pl.summary}` : pl.name);
      addPreloadedRef(pl.imageId);
    }
  }
  if (typeof search.record === "string") {
    const rec = worldEntries.find((w) => w.id === search.record);
    if (rec) {
      preloadedSnippets.push(rec.summary ? `${rec.name}: ${rec.summary}` : rec.name);
      addPreloadedRef(rec.imageId);
    }
  }
  if (typeof search.prompt === "string" && search.prompt.trim()) {
    preloadedSnippets.push(search.prompt.trim().slice(0, 1000));
  }

  const storyOptions = stories.map((story) => ({
    value: story.id,
    label: (story.season ? `S${story.season} E${story.episode} · ` : "") + story.title,
  }));

  const initialJobs = jobsPageResult.items.map((job) => ({
    id: job.id,
    status: job.status,
    modelCode: job.modelCode,
    creditAmount: job.creditAmount,
    assetId: job.assetId,
    provider: job.provider,
    createdAt: job.createdAt.toISOString(),
    approvedAt: job.approvedAt?.toISOString() ?? null,
    cancelRequestedAt: job.cancelRequestedAt?.toISOString() ?? null,
  }));

  return (
    <Suspense fallback={<CreativeWorkspaceSkeleton label={st("loading")} />}>
      <AiStudioWorkspace
        universeId={id}
        path={path}
        editable={editable}
        creativeConfig={creativeConfig}
        initialTab={typeof search.tab === "string" ? search.tab : undefined}
        initialPrompt={preloadedSnippets.join("\n")}
        initialRefs={preloadedRefs}
        status={status}
        characters={approvedChars}
        places={approvedPlaces}
        worldEntries={worldEntries}
        relationships={relationshipSnippets}
        worldStyleTitle={worldStyleTitle}
        worldStyle={worldStyle}
        stories={storyOptions}
        images={images}
        videos={videos}
        audios={audios}
        voiceOptions={voiceOptions}
        initialJobs={initialJobs}
        initialJobsPagination={{
          page: jobsPageResult.page,
          totalPages: jobsPageResult.totalPages,
          total: jobsPageResult.total,
          limit: jobsPageResult.limit,
        }}
      />
    </Suspense>
  );
}
