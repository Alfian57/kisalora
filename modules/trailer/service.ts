import "server-only";
import { and, count, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import {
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
      storyId: trailerGenerations.storyId,
      title: trailerGenerations.title,
      mode: trailerGenerations.mode,
      preset: trailerGenerations.preset,
      aspectRatio: trailerGenerations.aspectRatio,
      targetDurationSec: trailerGenerations.targetDurationSec,
      createdAt: trailerGenerations.createdAt,
      storyTitle: stories.title,
    })
    .from(trailerGenerations)
    .leftJoin(stories, eq(stories.id, trailerGenerations.storyId))
    .where(eq(trailerGenerations.universeId, universeId))
    .orderBy(desc(trailerGenerations.createdAt))
    .limit(20);

  return rows.map((r) => ({
    ...r,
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
      storyId: trailerGenerations.storyId,
      title: trailerGenerations.title,
      mode: trailerGenerations.mode,
      preset: trailerGenerations.preset,
      aspectRatio: trailerGenerations.aspectRatio,
      targetDurationSec: trailerGenerations.targetDurationSec,
      createdAt: trailerGenerations.createdAt,
      storyTitle: stories.title,
    })
    .from(trailerGenerations)
    .leftJoin(stories, eq(stories.id, trailerGenerations.storyId))
    .where(eq(trailerGenerations.universeId, universeId))
    .orderBy(desc(trailerGenerations.createdAt), desc(trailerGenerations.id))
    .limit(limit)
    .offset((currentPage - 1) * limit);

  return {
    items: rows.map((r) => ({
      ...r,
      status: "READY",
      createdAt: r.createdAt.toISOString(),
    })),
    total,
    page: currentPage,
    totalPages,
    limit,
  };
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

    const preset = TRAILER_PRESET_MAP.get(input.preset) ?? TRAILER_PRESET_MAP.get("higgsfield_hype")!;
    const effectiveDurationSec = input.autoMode ? preset.defaultDurationSec : input.targetDurationSec;
    const effectiveAspectRatio = input.autoMode ? preset.defaultAspectRatio : input.aspectRatio;
    const trailerTitle = input.title?.trim()
      || (input.language === "id"
        ? `[Trailer] ${universe.name} — ${preset.labelId}`
        : `[Trailer] ${universe.name} — ${preset.labelEn}`);

    const beats = designTrailerBeats({
      universeName: universe.name,
      universeDescription: universe.description,
      genre: universe.genre,
      preset: input.preset,
      targetDurationSec: effectiveDurationSec,
      tagline: input.tagline,
      ctaText: input.ctaText,
      language: input.language,
    });

    // Gather existing ready visual & audio assets for fast-cut remixing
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
      .limit(40);

    const normalizedMedia: TrailerMediaSource[] = mediaQuery.map((a) => ({
      id: a.id,
      assetType: a.assetType,
      durationMs: a.durationMs,
      originalName: a.originalName ?? "media",
    }));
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
    const composition = assembleTrailerComposition({
      beats: cappedBeats,
      aspectRatio: effectiveAspectRatio,
      preset: input.preset,
      visualAssets: input.mode === "remix_existing" ? visualAssets : [],
      audioAssets: input.mode === "remix_existing" ? audioAssets : [],
      includeKineticTitles: input.includeKineticTitles,
      shotIds: createdShotIds,
    });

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
