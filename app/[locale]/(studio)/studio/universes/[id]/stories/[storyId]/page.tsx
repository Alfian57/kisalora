import { shotScreenDirection } from "@/modules/story/video-guardrails";
import { eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getMessages, getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { getDatabase } from "@/db/client";
import { locationConnections } from "@/db/schema";
import { generationAvailable, getGenerationProviderMode } from "@/lib/config";
import { computeAiCapabilityFlags } from "@/modules/generation/provider-availability";
import { listModels } from "@/modules/generation/service";
import { ApiError } from "@/lib/http";
import { mediaIndex } from "@/modules/asset/service";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { analyzeSceneTransition, type SceneTransitionDiagnosis } from "@/modules/story/continuity-bridge";
import { castIds } from "@/modules/story/production";
import { listReferences } from "@/modules/story/references";
import { listStories, readStoryboard } from "@/modules/story/service";
import { getUniverseConnections } from "@/modules/universe/connections";
import { normalizeCreativeConfig } from "@/modules/universe/creative-config";
import { studioPath } from "@/modules/universe/preferences";
import { universeId } from "@/modules/universe/schemas";
import { listWorldRecords } from "@/modules/world/service";
import { ownedUniverse } from "../../owned-universe";
import { ShotAiTools } from "./shot-ai-tools";
import { ShotStage } from "./shot-stage";
import { StoryboardDesk } from "./storyboard-desk";
import { StoryEpisodeSwitcher } from "./story-episode-switcher";
import { SceneGeneratorTrigger } from "../scene-generator-trigger";
import css from "../../production.module.css";

export const instant = false;

export default async function StoryboardPage({ params, searchParams }: PageProps<"/[locale]/studio/universes/[id]/stories/[storyId]">) {
  const [{ locale, id, storyId }, search, copy, t] = await Promise.all([params, searchParams, getMessages(), getTranslations("production")]);
  if (!universeId.safeParse(storyId).success) notFound();
  const { creative: c, storyEditor: editor } = copy;
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  const editable = role !== "reviewer" && !universe.archivedAt;
  const owner = editable && role === "owner";
  const [board, allStories, refs, plan, assets, world, connectionsIndex, locConnections, activeModels] = await Promise.all([
    readStoryboard(ownerId, storyId).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 404) notFound();
      throw error;
    }),
    listStories(ownerId, id),
    listReferences(ownerId, id),
    getDatabase().transaction((tx) => readEffectivePlan(tx, universe.ownerUserId)),
    mediaIndex(ownerId, id),
    listWorldRecords(ownerId, id),
    getUniverseConnections(ownerId, id, path),
    getDatabase().select().from(locationConnections).where(eq(locationConnections.universeId, id)),
    listModels(getDatabase()),
  ]);
  const aiCapabilities = computeAiCapabilityFlags(activeModels);
  if (board.universeId !== id) notFound();
  const { scenes, ...story } = board;
  const { limits } = plan;
  const script = search.mode === "script";
  const voice = search.mode === "dialogue";
  const scene = scenes.find((row) => row.id === search.scene)
    ?? scenes.find((row) => row.shots.some((item) => item.id === search.shot))
    ?? scenes[0];
  const shot = scene?.shots.find((row) => row.id === search.shot) ?? scene?.shots[0];
  const href = studioPath(path, "storyboard", storyId);
  const selected = (sceneId: string, shotId?: string, mode?: string) =>
    `${href}?scene=${sceneId}${shotId ? `&shot=${shotId}` : ""}${mode ? `&mode=${mode}` : ""}`;
  const tabLink = (mode: string) => scene ? selected(scene.id, shot?.id, mode) : `${href}${mode ? `?mode=${mode}` : ""}`;

  const active = assets.filter((row) => !row.archivedAt);
  const media = (kind: "image" | "video") => active.filter((row) => row.assetType === kind && row.approvedAt)
    .map((row) => ({ value: row.id, label: row.title || row.originalName || row.id }));
  const activeLocationVersion = new Map<string, number>();
  for (const row of refs.locations.filter((item) => item.approvedAt)) {
    activeLocationVersion.set(row.id, Math.max(activeLocationVersion.get(row.id) ?? 0, row.version));
  }
  const locations = refs.locations.filter((row) => row.approvedAt).map((row) => ({
    value: row.versionId, label: `${row.name} · v${row.version}${activeLocationVersion.get(row.id) === row.version ? ` · ${locale === "id" ? "aktif" : "active"}` : ""}`,
  }));
  const images = media("image");
  const options = {
    images,
    clips: media("video"),
    cast: refs.characters.filter((row) => row.approvedAt).map((row) => ({ value: row.versionId, label: `${row.name} · v${row.version}${row.activeVersionId === row.versionId ? ` · ${locale === "id" ? "aktif" : "active"}` : ""}` })),
    people: Array.from(new Map(refs.characters.map((row) => [row.id, row.name])), ([value, label]) => ({ value, label })),
    props: world.filter((row) => row.kind === "prop" && !row.archivedAt).flatMap((row) =>
      row.versions.filter((v) => v.approvedAt).map((v) => ({ value: v.id, label: v.title }))),
  };

  const castNames = shot
    ? refs.characters
        .filter((person) => castIds(shot).includes(person.versionId))
        .map((person) => ({ id: person.id, versionId: person.versionId, name: person.name }))
    : [];

  const referenceId = shot?.production.pictureId
    ?? refs.characters.find((row) => row.versionId === shot?.characterVersionId)?.imageId
    ?? refs.locations.find((row) => row.versionId === scene?.locationVersionId)?.imageId;

  const sceneIdx = scene ? scenes.findIndex((row) => row.id === scene.id) : -1;
  const prevScene = sceneIdx > 0 ? scenes[sceneIdx - 1] : undefined;
  let bridgeDiagnosis: SceneTransitionDiagnosis | null = null;
  if (prevScene && scene) {
    const prevLocRef = refs.locations.find((l) => l.versionId === prevScene.locationVersionId);
    const nextLocRef = refs.locations.find((l) => l.versionId === scene.locationVersionId);
    const locConn = prevLocRef && nextLocRef && prevLocRef.id !== nextLocRef.id
      ? locConnections.find(
          (c) =>
            (c.sourceLocationId === prevLocRef.id && c.targetLocationId === nextLocRef.id)
            || (c.sourceLocationId === nextLocRef.id && c.targetLocationId === prevLocRef.id && c.direction === "mutual"),
        )
      : undefined;
    const prevLast = prevScene.shots.at(-1);
    const nextFirst = scene.shots[0];
    bridgeDiagnosis = analyzeSceneTransition(
      {
        id: prevScene.id,
        position: prevScene.position,
        title: prevScene.title,
        summary: prevScene.summary,
        transition: prevScene.transition,
        locationVersionId: prevScene.locationVersionId,
        locationId: prevLocRef?.id ?? null,
        locationName: prevLocRef?.name ?? null,
        locationDescription: prevLocRef?.description ?? null,
        before: prevScene.before,
        after: prevScene.after,
        continuitySnapshot: prevScene.continuitySnapshot ?? {},
        lastShot: prevLast
          ? {
              id: prevLast.id,
              title: prevLast.title,
              action: prevLast.action,
              camera: prevLast.camera,
              characterVersionId: prevLast.characterVersionId,
              pictureId: prevLast.production.pictureId ?? null,
              videoId: prevLast.production.videoId ?? null,
              tailFrameAssetId: prevLast.tailFrameAssetId ?? null,
              screenDirection: shotScreenDirection(prevLast),
            }
          : null,
      },
      {
        id: scene.id,
        position: scene.position,
        title: scene.title,
        summary: scene.summary,
        transition: scene.transition,
        locationVersionId: scene.locationVersionId,
        locationId: nextLocRef?.id ?? null,
        locationName: nextLocRef?.name ?? null,
        locationDescription: nextLocRef?.description ?? null,
        before: scene.before,
        after: scene.after,
        continuitySnapshot: scene.continuitySnapshot ?? {},
        firstShot: nextFirst
          ? {
              id: nextFirst.id,
              title: nextFirst.title,
              action: nextFirst.action,
              camera: nextFirst.camera,
              characterVersionId: nextFirst.characterVersionId,
              pictureId: nextFirst.production.pictureId ?? null,
              videoId: nextFirst.production.videoId ?? null,
              screenDirection: shotScreenDirection(nextFirst),
            }
          : null,
      },
      {
        locationConnectionNote: locConn
          ? [locConn.label, locConn.travelTime, locConn.description].filter(Boolean).join(" · ")
          : null,
      },
    );
  }

  const generation = owner && limits.individualShotRegeneration && generationAvailable() && shot ? {
    provider: getGenerationProviderMode() === "live" ? "live" as const : "mock" as const,
    premiumAvailable: limits.premiumGeneration,
    universeId: id,
    shotId: shot.id,
    jobsPath: `/${locale}/studio/jobs`,
    initialReference: images.find((row) => row.value === referenceId)?.value,
    defaultAspectRatio: "16:9" as const,
    shotDurationMs: shot.durationMs,
    initialPrompt: shot.visualPrompt || shot.action,
    images: images.map(({ value, label }) => ({ id: value, title: label })),
    audioReferences: active.flatMap((asset) => asset.assetType === "audio" && asset.approvedAt && asset.durationMs
      && asset.durationMs >= 4000 && asset.durationMs <= 15000
      && asset.mime && ["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav"].includes(asset.mime) && asset.bytes <= 15_000_000
      ? [{ id: asset.id, title: asset.title || asset.originalName || asset.id, durationMs: asset.durationMs }] : []),
    copy: copy.generation,
  } : undefined;

  const creativeConfig = normalizeCreativeConfig(universe.creativeConfig);
  const sceneConn = scene ? connectionsIndex.byScene[scene.id] : undefined;
  const storyConn = connectionsIndex.byStory[story.id];
  const aiParams = new URLSearchParams({ tab: "image" });
  if (sceneConn?.cast[0]) aiParams.set("character", sceneConn.cast[0].id);
  if (sceneConn?.location) aiParams.set("place", sceneConn.location.id);
  const sceneContext = scene ? {
    location: sceneConn?.location ?? null,
    cast: sceneConn?.cast ?? [],
    props: sceneConn?.props ?? [],
    worldRecords: sceneConn?.worldRecords ?? [],
    aiHandoffHref: `${path}/ai?${aiParams.toString()}`,
    sequencerHref: studioPath(path, "edit", story.id),
    timelineClipCount: storyConn?.timelineClipCount ?? 0,
  } : undefined;

  const toolbarSlot = (
    <header className={css.tools} data-tour="storyboard-toolbar">
      <Tooltip content={c.stories} side="bottom">
        <Link className={css.tab} href={studioPath(path, "stories")} aria-label={c.stories}>
          <Icon name="chevronLeft" />
        </Link>
      </Tooltip>
      <h1 className={css.srOnly}>{story.title}</h1>
      <StoryEpisodeSwitcher
        path={path}
        currentId={story.id}
        episodes={allStories.map(({ id: epId, title, season, episode }) => ({ id: epId, title, season, episode }))}
        mode={script ? "script" : voice ? "dialogue" : "storyboard"}
        editable={editable}
      />
      <div className={css.tabs}>
        <Link className={css.tab} href={tabLink("script")} scroll={false} prefetch={false} aria-current={script ? "page" : undefined}>
          <Icon name="book" size={16} />{t("script")}
        </Link>
        <Link className={css.tab} href={tabLink("storyboard")} scroll={false} prefetch={false} aria-current={!script && !voice ? "page" : undefined}>
          <Icon name="storyboard" size={16} />{t("board")}
        </Link>
        <Link className={css.tab} href={tabLink("dialogue")} scroll={false} prefetch={false} aria-current={voice ? "page" : undefined}>
          <Icon name="mic" size={16} />{t("voice")}
        </Link>
      </div>
      <span className={css.grow} />
      {owner && (
        <SceneGeneratorTrigger
          path={path}
          planCode={plan.code}
          enabled={limits.aiSceneGenerator}
          editable={editable}
          creativeConfig={creativeConfig}
          defaultLanguage={story.language || universe.projectLanguage}
          stories={[{ value: story.id, label: story.title }]}
          locations={locations}
          characters={options.cast}
          initialStoryId={story.id}
        />
      )}
      <Link className={css.primary} href={studioPath(path, "edit", story.id)}>
        <Icon name="scissors" size={15} />{t("sequence")}
      </Link>
    </header>
  );

  const shotStageSlot = shot ? (
    <>
      <ShotStage
        actorId={ownerId}
        path={path}
        editable={editable}
        shot={shot}
        story={board}
        people={refs.characters}
        media={assets}
        generator={generation}
        shotAiLocked={owner && generationAvailable() && !limits.individualShotRegeneration}
        videoPreviewAllowed={aiCapabilities.video}
        planCode={plan.code}
        voiceMode={voice}
      />
      <ShotAiTools
        universeId={id}
        shotId={shot.id}
        pictureId={shot.production.pictureId ?? shot.production.previewPictureId ?? null}
        videoId={shot.production.videoId ?? shot.production.previewVideoId ?? null}
        faceReferences={active
          .filter((r) => r.assetType === "image" && Boolean(r.approvedAt))
          .map((r) => ({ id: r.id, title: r.title || r.originalName || r.id }))}
        dialogueLines={shot.dialogue.map((d) => ({ id: d.id, speaker: d.speaker, text: d.text, audioId: d.audioId }))}
        videoClips={active.filter((r) => r.assetType === "video").map((r) => ({ value: r.id, label: r.title || r.originalName || r.id }))}
        audioClips={active.filter((r) => r.assetType === "audio").map((r) => ({ value: r.id, label: r.title || r.originalName || r.id }))}
        canGenerate={owner && generationAvailable()}
        dialogueTtsAllowed={aiCapabilities.dialogueTts}
        lipSyncAllowed={aiCapabilities.lipSync}
        providerMode={getGenerationProviderMode() === "live" ? "live" : "mock"}
        copy={{
          visualConsistency: copy.visualConsistency,
          lipSync: copy.lipSync,
          voiceProfiles: copy.voiceProfiles,
        }}
      />
    </>
  ) : null;

  return (
    <StoryboardDesk
      board={board}
      path={path}
      href={href}
      storiesListHref={studioPath(path, "stories")}
      editable={editable}
      script={script}
      voice={voice}
      selectedSceneId={scene?.id}
      selectedShotId={shot?.id}
      locations={locations}
      options={options}
      castNames={castNames}
      sceneContext={sceneContext}
      bridgeDiagnosis={bridgeDiagnosis}
      editorCopy={editor}
      toolbarSlot={toolbarSlot}
      shotStageSlot={shotStageSlot}
      animaticCanGenerate={owner && generationAvailable() && limits.aiImageGeneration && aiCapabilities.image}
      dialogueBatchAllowed={owner && generationAvailable() && aiCapabilities.dialogueBatch}
      sketchToShotsAllowed={owner && generationAvailable() && aiCapabilities.visionLlm}
      providerMode={getGenerationProviderMode() === "live" ? "live" : "mock"}
    />
  );
}
