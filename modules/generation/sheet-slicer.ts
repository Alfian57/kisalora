import { createHash, randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import sharp from "sharp";
import type { Transaction } from "@/db/connect";
import {
  assetDependencies,
  characters,
  characterVersions,
  scenes,
  shots,
  storedImages,
  stories,
  universes,
  worldRecords,
  worldRecordVersions,
} from "@/db/schema";
import { commitStagedAsset, createScratchFilePath, deleteAssetObject } from "@/modules/asset/storage";
import { enforceAccountCapacity, readEffectivePlan } from "@/modules/plans/entitlements";

export type SheetGrid = {
  cols: number;
  rows: number;
};

export type SlicedPanelBuffer = {
  index: number;
  buffer: Buffer;
  width: number;
  height: number;
  bytes: number;
  sha256: string;
  mime: "image/webp";
};

/**
 * Computes an optimal 16:9-friendly grid layout for multi-panel sheets
 * (storyboard contact sheets, character lookbooks, or world props flat-lays).
 */
export function computeSheetGrid(count: number): SheetGrid {
  const safe = Math.max(1, Math.min(12, Math.floor(count)));
  if (safe === 1) return { cols: 1, rows: 1 };
  if (safe === 2) return { cols: 2, rows: 1 };
  if (safe <= 4) return { cols: 2, rows: 2 };
  if (safe <= 6) return { cols: 3, rows: 2 };
  if (safe <= 8) return { cols: 4, rows: 2 };
  return { cols: 4, rows: Math.ceil(safe / 4) };
}

export function buildStoryboardSheetPrompt(input: {
  sceneTitle: string;
  sceneGoal?: string | null;
  locationName?: string | null;
  locationNotes?: string | null;
  cols: number;
  rows: number;
  shots: Array<{
    index: number;
    title: string;
    action: string;
    framing?: string | null;
    cameraAngle?: string | null;
    cameraMovement?: string | null;
    characterNames?: string[];
  }>;
}): string {
  const lines = [
    `16:9 multi-panel cinematic storyboard contact sheet arranged in an exact ${input.cols}x${input.rows} uniform grid with thin dark borders between panels, read strictly left-to-right then top-to-bottom.`,
    `Scene: ${input.sceneTitle}${input.sceneGoal ? ` (${input.sceneGoal.slice(0, 120)})` : ""}.`,
    input.locationName
      ? `Setting: ${input.locationName}${input.locationNotes ? ` — ${input.locationNotes.slice(0, 140)}` : ""}.`
      : "",
    "Maintain consistent character faces, wardrobe, lighting, and color palette across every panel. Clean artwork with no speech bubbles, watermarks, or captions inside frames.",
    ...input.shots.map((shot) => {
      const cam = [shot.cameraAngle, shot.cameraMovement, shot.framing].filter(Boolean).join(", ");
      const cast = shot.characterNames?.length ? ` [${shot.characterNames.join(", ")}]` : "";
      return `Panel ${shot.index + 1}${cast}: ${shot.action || shot.title}${cam ? ` (${cam})` : ""}.`;
    }),
  ].filter(Boolean);
  return lines.join(" ").slice(0, 1950);
}

export function buildLookbookSheetPrompt(input: {
  characterName: string;
  appearance?: string | null;
  cols: number;
  rows: number;
  looks: Array<{
    index: number;
    name: string;
    kind: string;
    notes?: string | null;
  }>;
}): string {
  const lines = [
    `16:9 studio character alternate-look reference sheet arranged in an exact ${input.cols}x${input.rows} uniform grid with thin dark dividers, read left-to-right then top-to-bottom.`,
    `Subject: ${input.characterName}. ${input.appearance ? `Core identity: ${input.appearance.slice(0, 220)}.` : ""}`,
    "Keep exact same face, eyes, hair structure, and body proportions across all panels; vary only the requested outfit/expression/pose per panel on a clean neutral studio backdrop with no text labels.",
    ...input.looks.map(
      (look, idx) =>
        `Panel ${idx + 1} (${look.kind}): ${look.name}${look.notes ? ` — ${look.notes.slice(0, 120)}` : ""}.`,
    ),
  ].filter(Boolean);
  return lines.join(" ").slice(0, 1950);
}

export function buildPropsSheetPrompt(input: {
  universeTitle: string;
  cols: number;
  rows: number;
  props: Array<{
    index: number;
    title: string;
    description?: string | null;
  }>;
}): string {
  const lines = [
    `16:9 studio props catalog flat-lay reference sheet for "${input.universeTitle}" arranged in an exact ${input.cols}x${input.rows} uniform grid with thin dark dividers on a clean neutral dark studio backdrop.`,
    "Each cell isolates ONE prop cleanly centered with crisp material details, studio lighting, consistent visual style, and zero text or watermarks.",
    ...input.props.map(
      (prop, idx) =>
        `Cell ${idx + 1}: ${prop.title}${prop.description ? ` — ${prop.description.slice(0, 120)}` : ""}.`,
    ),
  ].filter(Boolean);
  return lines.join(" ").slice(0, 1950);
}

/**
 * Slices a uniform cols x rows contact sheet image into individual WebP panels using Sharp
 * at 0 AI credits, trimming 1.5% gutter per side to keep panel borders clean.
 */
export async function sliceGridImageToBuffers(
  source: string | Buffer,
  cols: number,
  rows: number,
  count: number,
): Promise<SlicedPanelBuffer[]> {
  const safeCols = Math.max(1, Math.min(6, Math.floor(cols)));
  const safeRows = Math.max(1, Math.min(6, Math.floor(rows)));
  const totalCells = Math.min(Math.max(1, Math.floor(count)), safeCols * safeRows);

  const meta = await sharp(source, { limitInputPixels: 32_000_000 }).metadata();
  const imgWidth = meta.width ?? 0;
  const imgHeight = meta.height ?? 0;
  if (imgWidth < safeCols * 16 || imgHeight < safeRows * 16) {
    throw new Error("Sheet image dimensions are too small to slice into grid panels.");
  }

  const cellW = Math.floor(imgWidth / safeCols);
  const cellH = Math.floor(imgHeight / safeRows);
  const trimX = cellW >= 64 ? Math.floor(cellW * 0.015) : 0;
  const trimY = cellH >= 64 ? Math.floor(cellH * 0.015) : 0;
  const cropW = Math.max(16, cellW - trimX * 2);
  const cropH = Math.max(16, cellH - trimY * 2);

  const results: SlicedPanelBuffer[] = [];
  for (let i = 0; i < totalCells; i += 1) {
    const row = Math.floor(i / safeCols);
    const col = i % safeCols;
    const left = Math.min(imgWidth - cropW, col * cellW + trimX);
    const top = Math.min(imgHeight - cropH, row * cellH + trimY);

    const buffer = await sharp(source, { limitInputPixels: 32_000_000 })
      .extract({ left, top, width: cropW, height: cropH })
      .webp({ quality: 88 })
      .toBuffer();

    const sha256 = createHash("sha256").update(buffer).digest("hex");
    results.push({
      index: i,
      buffer,
      width: cropW,
      height: cropH,
      bytes: buffer.length,
      sha256,
      mime: "image/webp",
    });
  }
  return results;
}

export async function sliceAndLinkSheetOutputs(
  tx: Transaction,
  input: {
    ownerUserId: string;
    universeId: string;
    sheetAssetId: string;
    sheetFilePath: string;
    sheetTitle: string;
    folder: string;
    characterVersionId?: string;
    variantShotId?: string;
    syntheticPolicyVersion?: string | null;
    sheetLayout: {
      cols: number;
      rows: number;
      shotIds?: string[];
      lookIndices?: number[];
      propIds?: string[];
      panelCount?: number;
      panelLabels?: string[];
    };
    now: Date;
  },
): Promise<string[]> {
  const shotIds = input.sheetLayout.shotIds ?? [];
  const lookIndices = input.sheetLayout.lookIndices ?? [];
  const propIds = input.sheetLayout.propIds ?? [];
  const panelCount = input.sheetLayout.panelCount ?? 0;
  const panelLabels = input.sheetLayout.panelLabels ?? [];
  const targetCount = shotIds.length || lookIndices.length || propIds.length || panelCount;
  if (targetCount <= 0) return [];

  const panels = await sliceGridImageToBuffers(
    input.sheetFilePath,
    input.sheetLayout.cols,
    input.sheetLayout.rows,
    targetCount,
  );
  const totalPanelBytes = panels.reduce((sum, p) => sum + p.bytes, 0);

  // Verify storage quota before committing extracted panels
  const { limits } = await readEffectivePlan(tx, input.ownerUserId, input.now);
  const [{ usage }] = await tx
    .select({
      usage: sql<number>`coalesce(sum(${storedImages.bytes}), 0)`.mapWith(Number),
    })
    .from(storedImages)
    .innerJoin(universes, eq(universes.id, storedImages.universeId))
    .where(and(eq(storedImages.ownerUserId, input.ownerUserId), isNull(universes.deletedAt)));
  if (usage + totalPanelBytes > limits.storageBytes) {
    return [];
  }

  const createdPanelIds: string[] = [];
  const committedAssets: string[] = [];

  try {
    for (const panel of panels) {
      const panelLabel = panelLabels[panel.index] || `Panel ${panel.index + 1}`;
      const [inserted] = await tx
        .insert(storedImages)
        .values({
          ownerUserId: input.ownerUserId,
          universeId: input.universeId,
          assetType: "image",
          renderSource: "extract",
          originalName: `sheet-panel-${input.sheetAssetId}-${panel.index + 1}.webp`,
          title: `${input.sheetTitle.slice(0, 82)} (${panelLabel})`.slice(0, 120),
          tags: shotIds.length
            ? ["animatic-panel", "sheet-slice"]
            : lookIndices.length
              ? ["lookbook-panel", "sheet-slice"]
              : propIds.length
                ? ["prop-panel", "sheet-slice"]
                : ["casting-funnel", "sheet-slice"],
          folder: input.folder.slice(0, 80),
          parentAssetId: input.sheetAssetId,
          syntheticPolicyVersion: input.syntheticPolicyVersion ?? null,
          mime: panel.mime,
          bytes: panel.bytes,
          sha256: panel.sha256,
          width: panel.width,
          height: panel.height,
          readyAt: input.now,
        })
        .returning({ id: storedImages.id });

      if (!inserted) continue;
      const tempPath = await createScratchFilePath(`sheet-panel-${inserted.id}-${randomUUID()}.webp`);
      try {
        await writeFile(tempPath, panel.buffer, { mode: 0o640 });
        await commitStagedAsset(
          input.ownerUserId,
          input.universeId,
          "image",
          inserted.id,
          tempPath,
          panel.bytes,
          panel.sha256,
          panel.mime,
        );
        committedAssets.push(inserted.id);
      } finally {
        await rm(tempPath, { force: true }).catch(() => undefined);
      }

      // Use DB-checked relation "reference_to_output" + parentAssetId for provenance
      await tx
        .insert(assetDependencies)
        .values({
          universeId: input.universeId,
          sourceAssetId: input.sheetAssetId,
          targetAssetId: inserted.id,
          relation: "reference_to_output",
        })
        .onConflictDoNothing();

      createdPanelIds.push(inserted.id);
    }

    await enforceAccountCapacity(tx, input.ownerUserId, limits);

    // 1) Attach panels to shots.production.previewPictureId (never clobbering pictureId)
    if (shotIds.length > 0 && createdPanelIds.length > 0) {
      const shotRows = await tx
        .select({
          id: shots.id,
          storyId: scenes.storyId,
          production: shots.production,
        })
        .from(shots)
        .innerJoin(scenes, eq(scenes.id, shots.sceneId))
        .innerJoin(stories, eq(stories.id, scenes.storyId))
        .where(
          and(
            inArray(shots.id, shotIds),
            eq(stories.universeId, input.universeId),
            isNull(shots.deletedAt),
            isNull(scenes.deletedAt),
            isNull(stories.deletedAt),
          ),
        );
      const shotMap = new Map(shotRows.map((row) => [row.id, row]));
      const touchedStories = new Set<string>();
      for (let i = 0; i < Math.min(shotIds.length, createdPanelIds.length); i += 1) {
        const shotRow = shotMap.get(shotIds[i]);
        const panelId = createdPanelIds[i];
        if (!shotRow || !panelId) continue;
        await tx
          .update(shots)
          .set({
            production: {
              ...(shotRow.production ?? {}),
              previewPictureId: panelId,
              previewSource: "animatic_sheet",
            },
          })
          .where(eq(shots.id, shotRow.id));
        touchedStories.add(shotRow.storyId);
      }
      for (const storyId of touchedStories) {
        await tx
          .update(stories)
          .set({ revision: sql`${stories.revision} + 1`, updatedAt: input.now })
          .where(eq(stories.id, storyId));
      }
    }

    // 2) Attach panels to characterVersions.profile.gallery[lookIndex].imageId
    if (lookIndices.length > 0 && input.characterVersionId && createdPanelIds.length > 0) {
      const [version] = await tx
        .select({
          id: characterVersions.id,
          profile: characterVersions.profile,
          revision: characterVersions.revision,
        })
        .from(characterVersions)
        .innerJoin(characters, eq(characters.id, characterVersions.characterId))
        .where(
          and(
            eq(characterVersions.id, input.characterVersionId),
            eq(characters.universeId, input.universeId),
          ),
        )
        .limit(1);
      if (version?.profile?.gallery?.length) {
        const nextGallery = [...version.profile.gallery];
        let changed = false;
        for (let i = 0; i < Math.min(lookIndices.length, createdPanelIds.length); i += 1) {
          const idx = lookIndices[i];
          const panelId = createdPanelIds[i];
          if (idx >= 0 && idx < nextGallery.length && panelId && !nextGallery[idx].imageId) {
            nextGallery[idx] = { ...nextGallery[idx], imageId: panelId };
            changed = true;
          }
        }
        if (changed) {
          await tx
            .update(characterVersions)
            .set({
              profile: { ...version.profile, gallery: nextGallery },
              revision: version.revision + 1,
            })
            .where(eq(characterVersions.id, version.id));
        }
      }
    }

    // 3) Attach panels to latest worldRecordVersions.referenceId for props (non-destructive)
    if (propIds.length > 0 && createdPanelIds.length > 0) {
      for (let i = 0; i < Math.min(propIds.length, createdPanelIds.length); i += 1) {
        const recordId = propIds[i];
        const panelId = createdPanelIds[i];
        if (!recordId || !panelId) continue;
        const [latest] = await tx
          .select({
            id: worldRecordVersions.id,
            referenceId: worldRecordVersions.referenceId,
          })
          .from(worldRecordVersions)
          .innerJoin(worldRecords, eq(worldRecords.id, worldRecordVersions.recordId))
          .where(
            and(
              eq(worldRecords.id, recordId),
              eq(worldRecords.universeId, input.universeId),
              eq(worldRecords.kind, "prop"),
              isNull(worldRecords.archivedAt),
            ),
          )
          .orderBy(desc(worldRecordVersions.version))
          .limit(1);
        if (latest && !latest.referenceId) {
          await tx
            .update(worldRecordVersions)
            .set({ referenceId: panelId })
            .where(eq(worldRecordVersions.id, latest.id));
        }
      }
    }

    // 4) Attach 4-Up Keyframe Variants directly into shot.production.takeIds for immediate comparison & promotion
    if (input.variantShotId && createdPanelIds.length > 0 && !shotIds.length) {
      const [shotRow] = await tx
        .select({ id: shots.id, storyId: scenes.storyId, production: shots.production })
        .from(shots)
        .innerJoin(scenes, eq(scenes.id, shots.sceneId))
        .innerJoin(stories, eq(stories.id, scenes.storyId))
        .where(
          and(
            eq(shots.id, input.variantShotId),
            eq(stories.universeId, input.universeId),
            isNull(shots.deletedAt),
          ),
        )
        .limit(1);
      if (shotRow) {
        const existingTakes = shotRow.production?.takeIds ?? [];
        const mergedTakes = [...new Set([...existingTakes, ...createdPanelIds])].slice(0, 16);
        await tx
          .update(shots)
          .set({ production: { ...(shotRow.production ?? {}), takeIds: mergedTakes } })
          .where(eq(shots.id, shotRow.id));
        await tx
          .update(stories)
          .set({ revision: sql`${stories.revision} + 1`, updatedAt: input.now })
          .where(eq(stories.id, shotRow.storyId));
      }
    }

    return createdPanelIds;
  } catch (error) {
    await Promise.allSettled(
      committedAssets.map((assetId) =>
        deleteAssetObject(input.ownerUserId, input.universeId, "image", assetId),
      ),
    );
    throw error;
  }
}
