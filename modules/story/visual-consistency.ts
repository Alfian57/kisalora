import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import sharp from "sharp";
import { getDatabase } from "@/db/client";
import {
  characterVersions,
  locationVersions,
  scenes,
  shots,
  storedImages,
  stories,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getAssetStorage, userMediaObjectKey } from "@/modules/asset/storage-adapter";
import { getLlmProviderMode } from "@/modules/generation/providers/llm";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { getUniverseRole, universeAccessCondition } from "@/modules/universe/service";

export type VisualConsistencyMetric = {
  referenceAssetId: string;
  referenceRole: "character" | "location";
  referenceLabel: string;
  paletteScore: number;
  lightingScore: number;
  aspectAligned: boolean;
};

export type VisualConsistencyReport = {
  shotId: string;
  shotAssetId: string;
  mode: "mock" | "sharp_heuristic" | "vision_llm";
  overallScore: number;
  paletteScore: number;
  lightingScore: number;
  comparisons: VisualConsistencyMetric[];
  recommendations: string[];
};

type ImageStats = {
  meanR: number;
  meanG: number;
  meanB: number;
  luminance: number;
  contrast: number;
  aspectRatio: number;
};

export async function extractImageVisualStats(buffer: Buffer): Promise<ImageStats> {
  const meta = await sharp(buffer).metadata();
  const width = meta.width ?? 1;
  const height = meta.height ?? 1;
  const { data } = await sharp(buffer)
    .resize(32, 32, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixels = data.length / 3;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  const lums: number[] = [];

  for (let i = 0; i < data.length; i += 3) {
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    sumR += r;
    sumG += g;
    sumB += b;
    lums.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
  }

  const meanLum = lums.reduce((s, v) => s + v, 0) / Math.max(1, lums.length);
  const variance = lums.reduce((s, v) => s + (v - meanLum) ** 2, 0) / Math.max(1, lums.length);

  return {
    meanR: sumR / Math.max(1, pixels),
    meanG: sumG / Math.max(1, pixels),
    meanB: sumB / Math.max(1, pixels),
    luminance: meanLum,
    contrast: Math.sqrt(variance),
    aspectRatio: width / Math.max(1, height),
  };
}

export function compareImageStats(shot: ImageStats, ref: ImageStats): {
  paletteScore: number;
  lightingScore: number;
  aspectAligned: boolean;
} {
  const colorDist = Math.sqrt(
    (shot.meanR - ref.meanR) ** 2
    + (shot.meanG - ref.meanG) ** 2
    + (shot.meanB - ref.meanB) ** 2,
  );
  // Max Euclidean distance in 0..255 RGB is ~441.67
  const paletteScore = Math.max(0, Math.min(100, Math.round(100 - (colorDist / 260) * 100)));

  const lumDelta = Math.abs(shot.luminance - ref.luminance);
  const contrastDelta = Math.abs(shot.contrast - ref.contrast);
  const lightingPenalty = (lumDelta / 160) * 65 + (contrastDelta / 100) * 35;
  const lightingScore = Math.max(0, Math.min(100, Math.round(100 - lightingPenalty)));

  const aspectAligned = Math.abs(shot.aspectRatio - ref.aspectRatio) <= 0.35;
  return { paletteScore, lightingScore, aspectAligned };
}

async function readAssetBuffer(ownerUserId: string, universeId: string, assetId: string): Promise<Buffer | null> {
  const key = userMediaObjectKey(ownerUserId, universeId, "image", assetId);
  const storage = getAssetStorage();
  if (!(await storage.exists(key))) return null;
  const stream = await storage.get(key);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

export async function analyzeShotVisualConsistency(
  actorId: string,
  shotId: string,
  options?: { providerProcessingAccepted?: boolean },
): Promise<VisualConsistencyReport> {
  const db = getDatabase();
  const [row] = await db
    .select({
      shot: shots,
      scene: scenes,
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

  // Locate shot's primary visual image (ShotProduction.pictureId, tail frame, or latest ready image in universe)
  const prod = row.shot.production;
  const candidateShotAssetIds = [prod?.pictureId, row.shot.tailFrameAssetId].filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );

  let shotAssetId = candidateShotAssetIds[0] ?? null;
  if (!shotAssetId) {
    const [latestImage] = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          eq(storedImages.universeId, row.universeId),
          eq(storedImages.assetType, "image"),
          isNotNull(storedImages.readyAt),
          isNull(storedImages.archivedAt),
        ),
      )
      .orderBy(desc(storedImages.createdAt))
      .limit(1);
    shotAssetId = latestImage?.id ?? null;
  }

  if (!shotAssetId) {
    throw new ApiError(409, "NO_SHOT_IMAGE", "errors.validation");
  }

  const shotBuf = await readAssetBuffer(row.ownerUserId, row.universeId, shotAssetId);
  if (!shotBuf) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }
  const shotStats = await extractImageVisualStats(shotBuf);

  // Collect linked character & location reference images
  const refTargets: Array<{ assetId: string; role: "character" | "location"; label: string }> = [];
  if (row.shot.characterVersionId) {
    const [charVer] = await db
      .select({ imageId: characterVersions.imageId, label: characterVersions.label })
      .from(characterVersions)
      .where(eq(characterVersions.id, row.shot.characterVersionId))
      .limit(1);
    if (charVer?.imageId && charVer.imageId !== shotAssetId) {
      refTargets.push({ assetId: charVer.imageId, role: "character", label: charVer.label || "Character Reference" });
    }
  }
  if (row.scene.locationVersionId) {
    const [locVer] = await db
      .select({ imageId: locationVersions.imageId, description: locationVersions.description })
      .from(locationVersions)
      .where(eq(locationVersions.id, row.scene.locationVersionId))
      .limit(1);
    if (locVer?.imageId && locVer.imageId !== shotAssetId) {
      refTargets.push({ assetId: locVer.imageId, role: "location", label: "Location Reference" });
    }
  }

  // If no explicit linked refs had images, compare against up to 2 approved images in universe
  if (refTargets.length === 0) {
    const approvedRefs = await db
      .select({ id: storedImages.id, title: storedImages.title })
      .from(storedImages)
      .where(
        and(
          eq(storedImages.universeId, row.universeId),
          eq(storedImages.assetType, "image"),
          isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt),
          isNull(storedImages.archivedAt),
          inArray(storedImages.renderSource, ["upload", "mock", "fal"]),
        ),
      )
      .orderBy(desc(storedImages.approvedAt))
      .limit(3);
    for (const ref of approvedRefs) {
      if (ref.id !== shotAssetId) {
        refTargets.push({ assetId: ref.id, role: "character", label: ref.title || "Approved Reference" });
      }
      if (refTargets.length >= 2) break;
    }
  }

  const comparisons: VisualConsistencyMetric[] = [];
  for (const target of refTargets) {
    const refBuf = await readAssetBuffer(row.ownerUserId, row.universeId, target.assetId);
    if (!refBuf) continue;
    const refStats = await extractImageVisualStats(refBuf);
    const cmp = compareImageStats(shotStats, refStats);
    comparisons.push({
      referenceAssetId: target.assetId,
      referenceRole: target.role,
      referenceLabel: target.label,
      ...cmp,
    });
  }

  const paletteScore = comparisons.length
    ? Math.round(comparisons.reduce((sum, c) => sum + c.paletteScore, 0) / comparisons.length)
    : 85;
  const lightingScore = comparisons.length
    ? Math.round(comparisons.reduce((sum, c) => sum + c.lightingScore, 0) / comparisons.length)
    : 85;
  const overallScore = Math.round(paletteScore * 0.55 + lightingScore * 0.45);

  const recommendations: string[] = [];
  if (comparisons.length === 0) {
    recommendations.push("Attach an approved character or location reference image to benchmark visual drift.");
  }
  if (paletteScore < 70) {
    recommendations.push("Color palette diverges noticeably from approved references; reinforce palette tags in your visual prompt.");
  }
  if (lightingScore < 70) {
    recommendations.push("Lighting luminance/contrast shifted across shots; lock scene lighting and time-of-day cues.");
  }
  if (comparisons.some((c) => !c.aspectAligned)) {
    recommendations.push("Aspect ratio differs from reference framing; keep consistent framing ratio across shots.");
  }
  if (recommendations.length === 0) {
    recommendations.push("Palette and lighting are strongly aligned with approved creative references.");
  }

  const llmMode = getLlmProviderMode();
  let mode: VisualConsistencyReport["mode"] = llmMode === "mock" ? "mock" : "sharp_heuristic";
  let finalOverall = overallScore;
  let finalPalette = paletteScore;
  let finalLighting = lightingScore;
  let finalRecs = recommendations;

  // Only allow live paid OpenRouter Vision LLM when:
  // (1) explicit provider consent is provided,
  // (2) actor has owner/editor role (never read-only reviewer), and
  // (3) the universe's effective plan includes advancedContinuity (Creator/Studio or active One-Project Pass).
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  const canInvokeLiveVision = llmMode === "openrouter"
    && Boolean(openRouterKey)
    && comparisons.length > 0
    && options?.providerProcessingAccepted === true;
  let allowLiveVision = false;
  if (canInvokeLiveVision) {
    const [role, effective] = await Promise.all([
      getUniverseRole(actorId, row.universeId),
      db.transaction((tx) => readEffectivePlan(tx, row.ownerUserId, new Date(), row.universeId)),
    ]);
    allowLiveVision = (role === "owner" || role === "editor") && Boolean(effective.limits.advancedContinuity);
  }
  if (allowLiveVision && openRouterKey) {
    try {
      const thumbShot = (await sharp(shotBuf).resize(384, 384, { fit: "inside" }).jpeg({ quality: 75 }).toBuffer()).toString("base64");
      const firstRefBuf = await readAssetBuffer(row.ownerUserId, row.universeId, comparisons[0]!.referenceAssetId);
      if (firstRefBuf) {
        const thumbRef = (await sharp(firstRefBuf).resize(384, 384, { fit: "inside" }).jpeg({ quality: 75 }).toBuffer()).toString("base64");
        const visionModel = process.env.OPENROUTER_VISION_MODEL?.trim() || "google/gemini-2.5-flash";
        const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            authorization: `Bearer ${openRouterKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: visionModel,
            response_format: { type: "json_object" },
            max_tokens: 350,
            messages: [
              {
                role: "user",
                content: [
                  {
                    type: "text",
                    text: 'Compare visual consistency between image 1 (shot) and image 2 (approved reference). Return strict JSON: {"overallScore":0-100,"paletteScore":0-100,"lightingScore":0-100,"recommendations":["short tip"]}.',
                  },
                  { type: "image_url", image_url: { url: `data:image/jpeg;base64,${thumbShot}` } },
                  { type: "image_url", image_url: { url: `data:image/jpeg;base64,${thumbRef}` } },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(20_000),
        });
        if (response.ok) {
          const body = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const text = body.choices?.[0]?.message?.content;
          if (text) {
            const parsed = JSON.parse(text) as {
              overallScore?: number;
              paletteScore?: number;
              lightingScore?: number;
              recommendations?: string[];
            };
            if (
              typeof parsed.overallScore === "number"
              && typeof parsed.paletteScore === "number"
              && typeof parsed.lightingScore === "number"
            ) {
              finalOverall = Math.max(0, Math.min(100, Math.round(parsed.overallScore)));
              finalPalette = Math.max(0, Math.min(100, Math.round(parsed.paletteScore)));
              finalLighting = Math.max(0, Math.min(100, Math.round(parsed.lightingScore)));
              if (Array.isArray(parsed.recommendations) && parsed.recommendations.length > 0) {
                finalRecs = parsed.recommendations.filter((r): r is string => typeof r === "string").slice(0, 5);
              }
              mode = "vision_llm";
            }
          }
        }
      }
    } catch {
      // Fallback cleanly to deterministic sharp_heuristic metrics.
    }
  }

  return {
    shotId,
    shotAssetId,
    mode,
    overallScore: finalOverall,
    paletteScore: finalPalette,
    lightingScore: finalLighting,
    comparisons,
    recommendations: finalRecs,
  };
}
