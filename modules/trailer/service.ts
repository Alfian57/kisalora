import "server-only";
import { and, count, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import {
  dialogueLines,
  scenes,
  shots,
  storedImages,
  stories,
  storyTimelines,
  trailerGenerations,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { enforceCount } from "@/modules/plans/entitlements";
import { compositionSchema } from "@/modules/timeline/composition";
import { editUniverseContent, universeAccessCondition } from "@/modules/universe/service";
import {
  TRAILER_PRESET_MAP,
  trailerGenerateInput,
  type TrailerGenerateInput,
} from "./contracts";
import { assembleTrailerComposition, designTrailerBeats, type TrailerMediaSource } from "./director";

export async function listUniverseTrailers(ownerId: string, universeId: string) {
  const db = getDatabase();
  const [project] = await db
    .select({ id: universes.id })
    .from(universes)
    .where(and(eq(universes.id, universeId), universeAccessCondition(ownerId), isNull(universes.deletedAt)))
    .limit(1);
  if (!project) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const rows = await db
    .select({
      id: trailerGenerations.id,
      universeId: trailerGenerations.universeId,
      rawStoryId: trailerGenerations.storyId,
      activeStoryId: stories.id,
      title: trailerGenerations.title,
      mode: trailerGenerations.mode,
      preset: trailerGenerations.preset,
      aspectRatio: trailerGenerations.aspectRatio,
      targetDurationSec: trailerGenerations.targetDurationSec,
      createdAt: trailerGenerations.createdAt,
      storyTitle: stories.title,
    })
    .from(trailerGenerations)
    .leftJoin(stories, and(eq(stories.id, trailerGenerations.storyId), isNull(stories.deletedAt)))
    .where(eq(trailerGenerations.universeId, universeId))
    .orderBy(desc(trailerGenerations.createdAt))
    .limit(20);

  return rows.map(({ rawStoryId, activeStoryId, ...r }) => ({
    ...r,
    storyId: activeStoryId ?? null,
    storyDeleted: Boolean(rawStoryId && !activeStoryId),
    status: "READY",
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function listUniverseTrailersPage(
  ownerId: string,
  universeId: string,
  options: { page?: number; limit?: number } = {},
) {
  const db = getDatabase();
  const [project] = await db
    .select({ id: universes.id })
    .from(universes)
    .where(and(eq(universes.id, universeId), universeAccessCondition(ownerId), isNull(universes.deletedAt)))
    .limit(1);
  if (!project) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const limit = Math.min(Math.max(options.limit ?? 10, 1), 50);
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: count() })
    .from(trailerGenerations)
    .where(eq(trailerGenerations.universeId, universeId));
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const currentPage = Math.min(Math.max(1, options.page ?? 1), totalPages);

  const rows = await db
    .select({
      id: trailerGenerations.id,
      universeId: trailerGenerations.universeId,
      rawStoryId: trailerGenerations.storyId,
      activeStoryId: stories.id,
      title: trailerGenerations.title,
      mode: trailerGenerations.mode,
      preset: trailerGenerations.preset,
      aspectRatio: trailerGenerations.aspectRatio,
      targetDurationSec: trailerGenerations.targetDurationSec,
      createdAt: trailerGenerations.createdAt,
      storyTitle: stories.title,
    })
    .from(trailerGenerations)
    .leftJoin(stories, and(eq(stories.id, trailerGenerations.storyId), isNull(stories.deletedAt)))
    .where(eq(trailerGenerations.universeId, universeId))
    .orderBy(desc(trailerGenerations.createdAt), desc(trailerGenerations.id))
    .limit(limit)
    .offset((currentPage - 1) * limit);

  return {
    items: rows.map(({ rawStoryId, activeStoryId, ...r }) => ({
      ...r,
      storyId: activeStoryId ?? null,
      storyDeleted: Boolean(rawStoryId && !activeStoryId),
      status: "READY",
      createdAt: r.createdAt.toISOString(),
    })),
    total,
    page: currentPage,
    totalPages,
    limit,
  };
}

export async function deleteUniverseTrailer(
  actorId: string,
  universeId: string,
  trailerId: string,
) {
  return editUniverseContent(actorId, universeId, async (tx) => {
    const [deleted] = await tx
      .delete(trailerGenerations)
      .where(and(eq(trailerGenerations.id, trailerId), eq(trailerGenerations.universeId, universeId)))
      .returning({ id: trailerGenerations.id });
    if (!deleted) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    return { id: deleted.id, deleted: true as const };
  });
}

export async function generateUniverseTrailer(
  ownerId: string,
  universeId: string,
  raw: TrailerGenerateInput,
) {
  const input = trailerGenerateInput.parse(raw);

  return editUniverseContent(ownerId, universeId, async (tx, limits, projectOwnerId) => {
    const [universe] = await tx
      .select({
        id: universes.id,
        name: universes.name,
        description: universes.description,
        genre: universes.genre,
        projectLanguage: universes.projectLanguage,
      })
      .from(universes)
      .where(and(eq(universes.id, universeId), isNull(universes.deletedAt)))
      .limit(1);
    if (!universe) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const [{ usedStories }] = await tx
      .select({ usedStories: count() })
      .from(stories)
      .where(and(eq(stories.universeId, universeId), isNull(stories.deletedAt)));
    enforceCount(usedStories, limits.stories);

    let sourceStory: { id: string; title: string; synopsis: string } | null = null;
    const sourceSceneSummaries: string[] = [];
    const prioritizedAssetIds = new Set<string>();
    if (input.sourceStoryId) {
      const [foundStory] = await tx
        .select({ id: stories.id, title: stories.title, synopsis: stories.synopsis })
        .from(stories)
        .where(and(eq(stories.id, input.sourceStoryId), eq(stories.universeId, universeId), isNull(stories.deletedAt)))
        .limit(1);
      if (!foundStory) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
      sourceStory = foundStory;

      const storyScenes = await tx
        .select({ id: scenes.id, title: scenes.title, summary: scenes.summary })
        .from(scenes)
        .where(and(eq(scenes.storyId, foundStory.id), isNull(scenes.deletedAt)))
        .orderBy(scenes.position);
      for (const sc of storyScenes) {
        const snippet = [sc.title, sc.summary].filter(Boolean).join(": ").trim();
        if (snippet) sourceSceneSummaries.push(snippet.slice(0, 160));
      }
      if (storyScenes.length > 0) {
        const storyShots = await tx
          .select({ production: shots.production, tailFrameAssetId: shots.tailFrameAssetId })
          .from(shots)
          .where(and(inArray(shots.sceneId, storyScenes.map((s) => s.id)), isNull(shots.deletedAt)));
        for (const sh of storyShots) {
          if (sh.production?.videoId) prioritizedAssetIds.add(sh.production.videoId);
          if (sh.production?.pictureId) prioritizedAssetIds.add(sh.production.pictureId);
          if (sh.production?.previewVideoId) prioritizedAssetIds.add(sh.production.previewVideoId);
          if (sh.production?.previewPictureId) prioritizedAssetIds.add(sh.production.previewPictureId);
          for (const takeId of sh.production?.takeIds ?? []) prioritizedAssetIds.add(takeId);
          if (sh.tailFrameAssetId) prioritizedAssetIds.add(sh.tailFrameAssetId);
        }
      }
      const [storyDial, storyTl] = await Promise.all([
        tx
          .select({ audioId: dialogueLines.audioId })
          .from(dialogueLines)
          .where(and(eq(dialogueLines.storyId, foundStory.id), isNotNull(dialogueLines.audioId))),
        tx
          .select({ composition: storyTimelines.composition })
          .from(storyTimelines)
          .where(eq(storyTimelines.storyId, foundStory.id))
          .limit(1),
      ]);
      for (const dl of storyDial) {
        if (dl.audioId) prioritizedAssetIds.add(dl.audioId);
      }
      for (const clip of storyTl[0]?.composition?.clips ?? []) {
        if (clip.assetId) prioritizedAssetIds.add(clip.assetId);
      }
    }

    const preset = TRAILER_PRESET_MAP.get(input.preset) ?? TRAILER_PRESET_MAP.get("higgsfield_hype")!;
    const effectiveDurationSec = input.autoMode ? preset.defaultDurationSec : input.targetDurationSec;
    const effectiveAspectRatio = input.autoMode ? preset.defaultAspectRatio : input.aspectRatio;
    const subjectLabel = sourceStory?.title || universe.name;
    const trailerTitle = input.title?.trim()
      || (input.language === "id"
        ? `[Trailer] ${subjectLabel} — ${preset.labelId}`
        : `[Trailer] ${subjectLabel} — ${preset.labelEn}`);

    const beats = designTrailerBeats({
      universeName: universe.name,
      universeDescription: universe.description,
      genre: universe.genre,
      preset: input.preset,
      targetDurationSec: effectiveDurationSec,
      tagline: input.tagline,
      ctaText: input.ctaText,
      language: input.language,
      sourceStoryTitle: sourceStory?.title,
      sourceStorySynopsis: sourceStory?.synopsis,
      sourceSceneSummaries,
    });

    // Gather existing ready visual & audio assets for fast-cut remixing,
    // prioritizing assets belonging to sourceStoryId when selected.
    const mediaQuery = await tx
      .select({
        id: storedImages.id,
        assetType: storedImages.assetType,
        durationMs: storedImages.durationMs,
        originalName: storedImages.originalName,
      })
      .from(storedImages)
      .where(and(
        eq(storedImages.universeId, universeId),
        eq(storedImages.ownerUserId, projectOwnerId),
        isNotNull(storedImages.readyAt),
        isNull(storedImages.archivedAt),
        input.selectedAssetIds?.length ? inArray(storedImages.id, input.selectedAssetIds) : undefined,
      ))
      .orderBy(desc(storedImages.createdAt))
      .limit(60);

    const normalizedMedia: TrailerMediaSource[] = mediaQuery
      .map((a) => ({
        id: a.id,
        assetType: a.assetType,
        durationMs: a.durationMs,
        originalName: a.originalName ?? "media",
      }))
      .sort((a, b) => Number(prioritizedAssetIds.has(b.id)) - Number(prioritizedAssetIds.has(a.id)));
    const visualAssets: TrailerMediaSource[] = normalizedMedia.filter(
      (a) => a.assetType === "video" || a.assetType === "image",
    );
    const audioAssets: TrailerMediaSource[] = normalizedMedia.filter((a) => a.assetType === "audio");

    // Create dedicated Trailer Story + Fast-Paced Scene + Shots
    const [story] = await tx
      .insert(stories)
      .values({
        universeId,
        title: trailerTitle.slice(0, 120),
        synopsis: (input.tagline || preset.descriptionEn).slice(0, 2000),
        language: input.language,
        style: `Fast-paced commercial trailer (${preset.code})`,
      })
      .returning({ id: stories.id, title: stories.title });

    const [scene] = await tx
      .insert(scenes)
      .values({
        storyId: story!.id,
        position: 1,
        title: input.language === "id" ? "Montase Trailer Cepat" : "Fast-Cut Trailer Montage",
        summary: `${preset.labelEn} · ${effectiveAspectRatio} · ${effectiveDurationSec}s`,
        cameraAngleMode: "auto",
        cameraAngle: beats[0]?.cameraAngle ?? "low_angle",
      })
      .returning({ id: scenes.id });

    const createdShotIds: string[] = [];
    const cappedBeats = beats.slice(0, Math.min(beats.length, limits.shots));
    for (let i = 0; i < cappedBeats.length; i += 1) {
      const beat = cappedBeats[i]!;
      const matchedVisual = input.mode === "remix_existing" && visualAssets.length > 0
        ? visualAssets[i % visualAssets.length]
        : null;
      const [shot] = await tx
        .insert(shots)
        .values({
          sceneId: scene!.id,
          position: i + 1,
          title: `${beat.phase.toUpperCase()} #${i + 1}: ${beat.headline.slice(0, 80)}`.slice(0, 120),
          action: beat.action.slice(0, 2000),
          visualPrompt: beat.visualPrompt.slice(0, 2000),
          camera: beat.cameraLabel.slice(0, 160),
          durationMs: beat.durationMs,
          production: {
            status: matchedVisual ? "approved" : "draft",
            cameraAngleMode: "auto",
            cameraAngle: beat.cameraAngle,
            cameraMovement: beat.cameraMovement as "zoom_push" | "whip_pan",
            cameraLens: beat.cameraLens as "35mm_cinematic" | "24mm_wide",
            ...(matchedVisual?.assetType === "video" ? { videoId: matchedVisual.id } : {}),
            ...(matchedVisual?.assetType === "image" ? { pictureId: matchedVisual.id } : {}),
          },
        })
        .returning({ id: shots.id });
      createdShotIds.push(shot!.id);
    }

    // Assemble an immediately editable & exportable Sequencer timeline!
    const composition = compositionSchema.parse(
      assembleTrailerComposition({
        beats: cappedBeats,
        aspectRatio: effectiveAspectRatio,
        preset: input.preset,
        visualAssets: input.mode === "remix_existing" ? visualAssets : [],
        audioAssets: input.mode === "remix_existing" ? audioAssets : [],
        includeKineticTitles: input.includeKineticTitles,
        shotIds: createdShotIds,
      }),
    );

    await tx.insert(storyTimelines).values({
      storyId: story!.id,
      revision: 1,
      composition,
      updatedBy: ownerId,
      updatedAt: new Date(),
    });

    const totalDurationMs = cappedBeats.reduce((sum, b) => sum + b.durationMs, 0);
    const [trailer] = await tx
      .insert(trailerGenerations)
      .values({
        ownerUserId: ownerId,
        universeId,
        storyId: story!.id,
        title: trailerTitle.slice(0, 120),
        mode: input.mode,
        preset: input.preset,
        aspectRatio: effectiveAspectRatio,
        targetDurationSec: effectiveDurationSec,
        hookHeadline: (input.tagline || cappedBeats[0]?.headline || "").slice(0, 160),
        ctaText: (input.ctaText || "").slice(0, 160),
        beatSheet: cappedBeats.map((b, idx) => ({
          index: b.index,
          durationMs: b.durationMs,
          headline: b.headline,
          visualPrompt: b.visualPrompt,
          cameraAngle: b.cameraAngle,
          motion: b.cameraMovement,
          sfxCue: b.phase === "drop" ? "bass_drop_impact" : "whip_riser",
          assetId: input.mode === "remix_existing" && visualAssets.length > 0
            ? visualAssets[idx % visualAssets.length]?.id ?? null
            : null,
        })),
      })
      .returning();

    return {
      trailer: {
        ...trailer!,
        status: "READY",
        createdAt: trailer!.createdAt.toISOString(),
      },
      storyId: story!.id,
      storyTitle: story!.title,
      beatCount: cappedBeats.length,
      remixedVisualCount: input.mode === "remix_existing" ? visualAssets.length : 0,
      remixedAudioCount: input.mode === "remix_existing" ? audioAssets.length : 0,
      estimatedDurationMs: totalDurationMs,
    };
  }, true);
}
