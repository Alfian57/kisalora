import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  generationJobs,
  generationQuotes,
  scenes,
  shots,
  storedImages,
  stories,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { universeAccessCondition } from "@/modules/universe/service";

export type TakeCompareEntry = {
  assetId: string;
  assetType: "image" | "video" | "audio";
  title: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  renderSource: string | null;
  createdAt: string;
  isActive: boolean;
  role: "picture" | "video" | "preview" | "take";
  modelCode: string | null;
  provider: string | null;
  seed: number | null;
  compiledPrompt: string | null;
  negativePrompt: string | null;
  referenceIds: string[];
};

export function GET(
  _request: Request,
  context: RouteContext<"/api/v1/shots/[id]/take-compare">,
) {
  return apiResponse(async () => {
    const { id: actorId } = await requireApiAccount();
    const shotId = z.uuid().parse((await context.params).id);
    const db = getDatabase();

    const [row] = await db
      .select({
        shot: shots,
        universeId: stories.universeId,
        ownerUserId: universes.ownerUserId,
      })
      .from(shots)
      .innerJoin(scenes, eq(scenes.id, shots.sceneId))
      .innerJoin(stories, eq(stories.id, scenes.storyId))
      .innerJoin(universes, eq(universes.id, stories.universeId))
      .where(
        and(
          eq(shots.id, shotId),
          universeAccessCondition(actorId),
          isNull(shots.deletedAt),
          isNull(scenes.deletedAt),
          isNull(stories.deletedAt),
          isNull(universes.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const prod = row.shot.production;
    const orderedIds = [
      ...new Set(
        [
          prod.pictureId,
          prod.videoId,
          prod.previewPictureId,
          prod.previewVideoId,
          ...(prod.takeIds ?? []),
        ].filter((id): id is string => Boolean(id)),
      ),
    ];

    if (orderedIds.length === 0) {
      return {
        shotId,
        shotTitle: row.shot.title,
        activePictureId: prod.pictureId ?? null,
        activeVideoId: prod.videoId ?? null,
        keyframeQaSummary: prod.keyframeQaSummary ?? null,
        takes: [] as TakeCompareEntry[],
      };
    }

    const assetRows = await db
      .select()
      .from(storedImages)
      .where(
        and(
          inArray(storedImages.id, orderedIds),
          eq(storedImages.universeId, row.universeId),
          eq(storedImages.ownerUserId, row.ownerUserId),
          isNotNull(storedImages.readyAt),
          isNull(storedImages.archivedAt),
        ),
      );

    const jobIds = [...new Set(assetRows.map((a) => a.generationJobId).filter((id): id is string => Boolean(id)))];
    const jobRows = jobIds.length
      ? await db
          .select({
            jobId: generationJobs.id,
            modelCode: generationJobs.modelCode,
            provider: generationJobs.provider,
            compiledPrompt: generationQuotes.compiledPrompt,
            negativePrompt: generationQuotes.negativePrompt,
            parameters: generationQuotes.parameters,
            referenceIds: generationQuotes.referenceIds,
          })
          .from(generationJobs)
          .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
          .where(inArray(generationJobs.id, jobIds))
      : [];

    const jobById = new Map(jobRows.map((j) => [j.jobId, j]));
    const assetById = new Map(assetRows.map((a) => [a.id, a]));

    const takes: TakeCompareEntry[] = [];
    for (const id of orderedIds) {
      const asset = assetById.get(id);
      if (!asset) continue;
      const meta = asset.generationJobId ? jobById.get(asset.generationJobId) : undefined;
      const rawSeed = (meta?.parameters as { seed?: unknown } | undefined)?.seed;
      const seed = typeof rawSeed === "number" && Number.isFinite(rawSeed) ? rawSeed : null;
      const role: TakeCompareEntry["role"] =
        id === prod.pictureId
          ? "picture"
          : id === prod.videoId
            ? "video"
            : id === prod.previewPictureId || id === prod.previewVideoId
              ? "preview"
              : "take";
      takes.push({
        assetId: asset.id,
        assetType: asset.assetType,
        title: asset.title || asset.originalName || asset.id.slice(0, 8),
        width: asset.width ?? null,
        height: asset.height ?? null,
        durationMs: asset.durationMs ?? null,
        renderSource: asset.renderSource ?? null,
        createdAt: asset.createdAt.toISOString(),
        isActive: id === prod.pictureId || id === prod.videoId,
        role,
        modelCode: meta?.modelCode ?? null,
        provider: meta?.provider ?? null,
        seed,
        compiledPrompt: meta?.compiledPrompt ?? null,
        negativePrompt: meta?.negativePrompt ?? null,
        referenceIds: Array.isArray(meta?.referenceIds) ? meta.referenceIds : [],
      });
    }

    return {
      shotId,
      shotTitle: row.shot.title,
      activePictureId: prod.pictureId ?? null,
      activeVideoId: prod.videoId ?? null,
      keyframeQaSummary: prod.keyframeQaSummary ?? null,
      takes,
    };
  });
}
