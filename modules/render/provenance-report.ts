import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { generationJobs, storedImages, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import type { Composition } from "@/modules/timeline/composition";
import { readTimeline } from "@/modules/timeline/service";
import { universeAccessCondition } from "@/modules/universe/service";

export type ProvenanceAssetSummary = {
  assetId: string;
  assetType: "image" | "audio" | "video";
  origin: "ai_generated" | "ai_derived" | "creator_uploaded";
  modelCode: string | null;
  provider: string | null;
  durationOnTimelineMs: number;
};

export type TimelineProvenanceReport = {
  storyId: string;
  storyTitle: string;
  generatedAt: string;
  totalTimelineMs: number;
  aiDurationMs: number;
  aiPercentage: number;
  youtubeDisclosureRequired: boolean;
  tiktokAiLabelRecommended: boolean;
  modelsUsed: string[];
  providersUsed: string[];
  counts: {
    aiGenerated: number;
    aiDerived: number;
    creatorUploaded: number;
  };
  disclosureTextEn: string;
  disclosureTextId: string;
  assets: ProvenanceAssetSummary[];
};

/**
 * Pure AI Provenance & Platform Disclosure Calculator (YouTube Altered/Synthetic Content, TikTok AI Label, C2PA summary).
 */
export function computeProvenanceSummary(input: {
  storyId: string;
  storyTitle: string;
  composition: Composition;
  assetInfoById: ReadonlyMap<
    string,
    {
      assetType: "image" | "audio" | "video";
      generationJobId: string | null;
      renderSource: string | null;
      modelCode: string | null;
      provider: string | null;
    }
  >;
}): TimelineProvenanceReport {
  const durationByAsset = new Map<string, number>();
  let totalTimelineMs = 0;

  for (const clip of input.composition.clips) {
    if (!clip.assetId || clip.disabled || clip.isAdjustmentLayer) continue;
    durationByAsset.set(clip.assetId, (durationByAsset.get(clip.assetId) ?? 0) + clip.durationMs);
    if (clip.trackId === "V1") {
      totalTimelineMs = Math.max(totalTimelineMs, clip.startMs + clip.durationMs);
    }
  }
  if (totalTimelineMs === 0) {
    totalTimelineMs = input.composition.clips.reduce((m, c) => Math.max(m, c.startMs + c.durationMs), 0);
  }

  let aiDurationMs = 0;
  let aiGenerated = 0;
  let aiDerived = 0;
  let creatorUploaded = 0;
  const modelsSet = new Set<string>();
  const providersSet = new Set<string>();
  const assets: ProvenanceAssetSummary[] = [];

  for (const [assetId, durMs] of durationByAsset.entries()) {
    const info = input.assetInfoById.get(assetId);
    if (!info) continue;
    const origin: ProvenanceAssetSummary["origin"] = info.generationJobId || info.renderSource === "mock"
      ? "ai_generated"
      : info.renderSource === "extract"
        ? "ai_derived"
        : "creator_uploaded";

    if (origin === "ai_generated") {
      aiGenerated += 1;
      aiDurationMs += durMs;
    } else if (origin === "ai_derived") {
      aiDerived += 1;
      aiDurationMs += durMs;
    } else {
      creatorUploaded += 1;
    }

    if (info.modelCode) modelsSet.add(info.modelCode);
    if (info.provider) providersSet.add(info.provider);

    assets.push({
      assetId,
      assetType: info.assetType,
      origin,
      modelCode: info.modelCode,
      provider: info.provider,
      durationOnTimelineMs: durMs,
    });
  }

  const totalClipDuration = [...durationByAsset.values()].reduce((s, d) => s + d, 0);
  const aiPercentage = totalClipDuration > 0
    ? Math.min(100, Math.round((aiDurationMs / totalClipDuration) * 100))
    : 0;
  const youtubeDisclosureRequired = aiGenerated > 0 || aiDerived > 0;
  const modelsUsed = [...modelsSet].sort();
  const providersUsed = [...providersSet].sort();

  const disclosureTextEn = youtubeDisclosureRequired
    ? `AI-Assisted Production Disclosure: ${aiPercentage}% of timeline media was created or derived using generative AI tools (${modelsUsed.join(", ") || "Kisalora AI Studio"}). Enable "Altered or synthetic content" when uploading to YouTube Studio / TikTok.`
    : "No generative AI assets detected on this timeline (100% creator-uploaded media).";

  const disclosureTextId = youtubeDisclosureRequired
    ? `Pengungkapan Produksi AI: ${aiPercentage}% media timeline dibuat/diturunkan menggunakan AI generatif (${modelsUsed.join(", ") || "Kisalora AI Studio"}). Aktifkan label "Konten yang diubah atau sintetis" saat mengunggah ke YouTube Studio / TikTok.`
    : "Tidak ada aset AI generatif pada timeline ini (100% media unggahan kreator).";

  return {
    storyId: input.storyId,
    storyTitle: input.storyTitle,
    generatedAt: new Date().toISOString(),
    totalTimelineMs,
    aiDurationMs,
    aiPercentage,
    youtubeDisclosureRequired,
    tiktokAiLabelRecommended: youtubeDisclosureRequired,
    modelsUsed,
    providersUsed,
    counts: { aiGenerated, aiDerived, creatorUploaded },
    disclosureTextEn,
    disclosureTextId,
    assets,
  };
}

export async function readTimelineProvenanceReport(
  actorId: string,
  storyId: string,
): Promise<TimelineProvenanceReport> {
  const db = getDatabase();
  const [storyRow] = await db
    .select({
      id: stories.id,
      title: stories.title,
      universeId: stories.universeId,
      ownerUserId: universes.ownerUserId,
    })
    .from(stories)
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(
      and(
        eq(stories.id, storyId),
        universeAccessCondition(actorId),
        isNull(stories.deletedAt),
        isNull(universes.deletedAt),
      ),
    )
    .limit(1);
  if (!storyRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const timeline = await readTimeline(actorId, storyId);
  const assetIds = [...new Set(timeline.composition.clips.map((c) => c.assetId).filter((id): id is string => Boolean(id)))];

  const assetRows = assetIds.length
    ? await db
        .select({
          id: storedImages.id,
          assetType: storedImages.assetType,
          generationJobId: storedImages.generationJobId,
          renderSource: storedImages.renderSource,
        })
        .from(storedImages)
        .where(
          and(
            inArray(storedImages.id, assetIds),
            eq(storedImages.universeId, storyRow.universeId),
            eq(storedImages.ownerUserId, storyRow.ownerUserId),
            isNotNull(storedImages.readyAt),
            isNull(storedImages.archivedAt),
          ),
        )
    : [];

  const jobIds = [...new Set(assetRows.map((a) => a.generationJobId).filter((id): id is string => Boolean(id)))];
  const jobRows = jobIds.length
    ? await db
        .select({ id: generationJobs.id, modelCode: generationJobs.modelCode, provider: generationJobs.provider })
        .from(generationJobs)
        .where(inArray(generationJobs.id, jobIds))
    : [];
  const jobById = new Map(jobRows.map((j) => [j.id, j]));

  const assetInfoById = new Map(
    assetRows.map((a) => {
      const job = a.generationJobId ? jobById.get(a.generationJobId) : undefined;
      return [
        a.id,
        {
          assetType: a.assetType,
          generationJobId: a.generationJobId,
          renderSource: a.renderSource,
          modelCode: job?.modelCode ?? null,
          provider: job?.provider ?? null,
        },
      ];
    }),
  );

  return computeProvenanceSummary({
    storyId,
    storyTitle: storyRow.title,
    composition: timeline.composition,
    assetInfoById,
  });
}
