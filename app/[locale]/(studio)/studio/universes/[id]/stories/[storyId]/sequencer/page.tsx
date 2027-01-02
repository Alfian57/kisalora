import { notFound } from "next/navigation";
import { getDatabase } from "@/db/client";
import { generationAvailable, getGenerationProviderMode } from "@/lib/config";
import { ApiError } from "@/lib/http";
import { parsePageParam } from "@/lib/pagination";
import { computeAiCapabilityFlags } from "@/modules/generation/provider-availability";
import { listModels } from "@/modules/generation/service";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { readStoryboard } from "@/modules/story/service";
import { getProjectPreferences } from "@/modules/universe/hub";
import { universeId } from "@/modules/universe/schemas";
import { listMedia, referencedMedia } from "@/modules/timeline/media";
import { listEditorEpisodes } from "@/modules/timeline/episodes";
import { readTimeline } from "@/modules/timeline/service";
import { ownedUniverse } from "../../../owned-universe";
import { Editor } from "./editor";

export const instant = false;

export default async function SequencerPage({ params, searchParams }:
  PageProps<"/[locale]/studio/universes/[id]/stories/[storyId]/sequencer">) {
  const { id, storyId } = await params;
  if (!universeId.safeParse(storyId).success) notFound();
  const { ownerId, universe, role, path } = await ownedUniverse(id);
  const [story, timeline, plan, preferences, episodes, search, activeModels] = await Promise.all([
    readStoryboard(ownerId, storyId), readTimeline(ownerId, storyId),
    getDatabase().transaction((tx) => readEffectivePlan(tx, universe.ownerUserId)),
    getProjectPreferences(ownerId, id), listEditorEpisodes(ownerId, id), searchParams,
    listModels(getDatabase()),
  ]).catch((error: unknown): never => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });
  const aiCapabilities = computeAiCapabilityFlags(activeModels);
  const { limits } = plan;
  const aiProvider = getGenerationProviderMode() === "live" ? "live" as const : "mock" as const;
  const mode = typeof search.mode === "string" && ["audio", "export"].includes(search.mode) ? search.mode : "edit";
  const rawType = typeof search.type === "string" && ["all", "image", "video", "audio"].includes(search.type) ? search.type : undefined;
  const type = rawType ? rawType === "all" ? undefined : rawType as "image" | "video" | "audio"
    : mode === "audio" ? "audio" : undefined;
  const q = typeof search.q === "string" ? search.q.slice(0, 120) : undefined;
  const cursor = typeof search.cursor === "string" && universeId.safeParse(search.cursor).success ? search.cursor : undefined;
  const mediaPage = parsePageParam(search.page, 1);
  const page = await listMedia(ownerId, storyId, cursor, { q, type, page: mediaPage });
  if (story.universeId !== id) notFound();
  const ids = new Set(timeline.composition.clips.flatMap((clip) => clip.assetId ? [clip.assetId] : []));
  const scenes = story.scenes.map((scene) => ({
    id: scene.id,
    title: scene.title,
    transition: scene.transition,
    continuitySnapshot: scene.continuitySnapshot ?? undefined,
    shots: scene.shots.map((shot) => {
      const { pictureId, videoId } = shot.production;
      if (pictureId) ids.add(pictureId);
      if (videoId) ids.add(videoId);
      if (shot.tailFrameAssetId) ids.add(shot.tailFrameAssetId);
      const dialogue = shot.dialogue.map(({ text, speaker, audioId, startMs, endMs }) => {
        if (audioId) ids.add(audioId);
        return { text, speaker, audioId, startMs, endMs };
      });
      return {
        id: shot.id,
        title: shot.title,
        durationMs: shot.durationMs,
        approved: shot.production.status === "approved",
        pictureId,
        videoId,
        tailFrameAssetId: shot.tailFrameAssetId ?? undefined,
        dialogue,
      };
    }),
  }));
  for (const item of page.items) ids.delete(item.id);
  const linked = await referencedMedia(ownerId, id, ids);
  const resume = preferences?.lastStoryId === storyId
    ? { playheadMs: preferences.playheadMs, selectedClipId: preferences.selectedClipId }
    : { playheadMs: 0, selectedClipId: null };
  return (
    <Editor key={storyId} actorId={ownerId} projectId={id} storyId={storyId} storyTitle={story.title} storyLanguage={story.language || universe.projectLanguage} path={path} episodes={episodes} scenes={scenes}
      mode={mode === "audio" || mode === "export" ? mode : "edit"} resume={resume}
      canEdit={limits.sequencer && role !== "reviewer" && !universe.archivedAt} owner={role === "owner"}
      archived={!!universe.archivedAt} items={[...page.items, ...linked]} poolIds={page.items.map((item) => item.id)} nextCursor={page.nextCursor}
      mediaPage={page.page} mediaTotalPages={page.totalPages} mediaTotal={page.total} mediaLimit={page.limit}
      limits={{
        sequencer: limits.sequencer,
        maxRenderSeconds: limits.maxRenderSeconds,
        maxRenderHeight: limits.maxRenderHeight,
        renders: limits.renders,
        versions: limits.versions,
        stories: limits.stories,
        renderWatermark: limits.renderWatermark,
        aiAutoCaption: limits.aiAutoCaption,
      }}
      planCode={plan.code}
      aiLimits={limits}
      aiProvider={aiProvider}
      restrictedMediaAllowed={generationAvailable() && aiCapabilities.lipSync}
      audioIsolationAllowed={generationAvailable() && aiCapabilities.audioIsolation}
      promptExpandAvailable={aiCapabilities.promptExpand}
      initial={{ ...timeline, checkpoints: timeline.checkpoints.map((entry) => ({
        ...entry, createdAt: entry.createdAt.toISOString(),
      })) }} />
  );
}
