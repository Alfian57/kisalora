import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getDatabase } from "@/db/client";
import { mediaIndex } from "@/modules/asset/service";
import { getGenerationWorkspaceStatus } from "@/modules/generation/service";
import { listUniverseGenerationJobs } from "@/modules/generation/scene-generator";
import { listReferences } from "@/modules/story/references";
import { listStories } from "@/modules/story/service";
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

  const [status, refs, world, stories, assets, jobs] = await Promise.all([
    getGenerationWorkspaceStatus(getDatabase(), ownerId, id),
    listReferences(ownerId, id),
    listWorldRecords(ownerId, id),
    listStories(ownerId, id),
    mediaIndex(ownerId, id),
    listUniverseGenerationJobs(ownerId, id, 20),
  ]);

  const approvedChars = Array.from(
    new Map(refs.characters.filter((c) => c.approvedAt).map((c) => [c.id, c])).values(),
  ).map((c) => ({
    id: c.id,
    versionId: c.versionId,
    name: c.name,
    subtitle: c.profile.role ?? "",
    imageId: c.imageId,
    summary: [c.appearance, c.identity].filter(Boolean).join(" · ").slice(0, 240),
  }));

  const approvedPlaces = Array.from(
    new Map(refs.locations.filter((l) => l.approvedAt).map((l) => [l.id, l])).values(),
  ).map((l) => ({
    id: l.id,
    versionId: l.versionId,
    name: l.name,
    subtitle: l.details.region ?? "",
    imageId: l.imageId,
    summary: [l.description, l.placeProfile.atmosphere].filter(Boolean).join(" · ").slice(0, 240),
  }));

  const styleRecord = world.find((row) => row.kind === "style" && !row.archivedAt);
  const worldStyleTitle = styleRecord?.versions[0]?.title ?? "";
  const worldStyle = styleRecord?.versions[0]?.description ?? "";

  const images = assets
    .filter((asset) => asset.approvedAt && !asset.archivedAt && asset.assetType === "image")
    .map((asset) => ({ id: asset.id, title: asset.title || asset.originalName || asset.id }));

  const storyOptions = stories.map((story) => ({
    value: story.id,
    label: (story.season ? `S${story.season} E${story.episode} · ` : "") + story.title,
  }));

  const initialJobs = jobs.map((job) => ({
    id: job.id,
    status: job.status,
    modelCode: job.modelCode,
    creditAmount: job.creditAmount,
    assetId: job.assetId,
    provider: job.provider,
    createdAt: job.createdAt.toISOString(),
  }));

  return (
    <Suspense fallback={<CreativeWorkspaceSkeleton label={st("loading")} />}>
      <AiStudioWorkspace
        universeId={id}
        path={path}
        editable={editable}
        initialTab={typeof search.tab === "string" ? search.tab : undefined}
        status={status}
        characters={approvedChars}
        places={approvedPlaces}
        worldStyleTitle={worldStyleTitle}
        worldStyle={worldStyle}
        stories={storyOptions}
        images={images}
        initialJobs={initialJobs}
      />
    </Suspense>
  );
}
