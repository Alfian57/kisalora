import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import {
  characterReferenceSlots,
  characters,
  characterVersions,
  locations,
  locationVersions,
  universes,
  worldRecords,
  worldRecordVersions,
  type SceneState,
} from "@/db/schema";
import { normalizeCreativeConfig } from "@/modules/universe/creative-config";
import { auditRuleOfTwoProps, type RuleOfTwoPropFinding } from "./continuity-bridge";
import { castIds } from "./production";
import { readStoryboard } from "./service";

export type ScriptSupervisorSceneRow = {
  sceneId: string;
  position: number;
  title: string;
  location: {
    versionId: string;
    name: string;
    environmentState: string;
    spatialAnchor: string;
    motivatedLightSource: string;
    perspectiveMode: string;
    hasImage: boolean;
    goldenRulesReady: boolean;
  } | null;
  characters: Array<{
    versionId: string;
    characterId: string;
    name: string;
    versionLabel: string;
    activeOutfit: string;
    activeCondition: string;
    hasMasterSheet: boolean;
    hasVideoId: boolean;
  }>;
  propTitles: string[];
  shotsSummary: {
    total: number;
    approved: number;
    drafts: number;
    missingMedia: number;
    contactShotLeads: number;
  };
  stateBefore: SceneState;
  stateAfter: SceneState;
  warnings: string[];
};

export type StoryScriptSupervisorBoard = {
  storyId: string;
  storyTitle: string;
  universeId: string;
  masterStyleAssetId: string | null;
  headlessSheetDefault: boolean;
  ruleOfTwoProps: RuleOfTwoPropFinding[];
  scenes: ScriptSupervisorSceneRow[];
};

export async function getStoryScriptSupervisorBoard(
  actorId: string,
  storyId: string,
): Promise<StoryScriptSupervisorBoard> {
  const board = await readStoryboard(actorId, storyId);
  const db = getDatabase();

  const [universeRow, locRows, charRows, propRows] = await Promise.all([
    db
      .select({ creativeConfig: universes.creativeConfig })
      .from(universes)
      .where(eq(universes.id, board.universeId))
      .limit(1),
    db
      .select({
        versionId: locationVersions.id,
        name: locations.name,
        imageId: locationVersions.imageId,
        details: locationVersions.details,
      })
      .from(locationVersions)
      .innerJoin(locations, eq(locations.id, locationVersions.locationId))
      .where(eq(locations.universeId, board.universeId)),
    db
      .select({
        versionId: characterVersions.id,
        characterId: characters.id,
        name: characters.name,
        label: characterVersions.label,
        imageId: characterVersions.imageId,
        profile: characterVersions.profile,
      })
      .from(characterVersions)
      .innerJoin(characters, eq(characters.id, characterVersions.characterId))
      .where(eq(characters.universeId, board.universeId)),
    db
      .select({
        versionId: worldRecordVersions.id,
        recordId: worldRecords.id,
        title: worldRecordVersions.title,
        referenceId: worldRecordVersions.referenceId,
        approvedAt: worldRecordVersions.approvedAt,
      })
      .from(worldRecordVersions)
      .innerJoin(worldRecords, eq(worldRecords.id, worldRecordVersions.recordId))
      .where(
        and(
          eq(worldRecords.universeId, board.universeId),
          eq(worldRecords.kind, "prop"),
          isNull(worldRecords.archivedAt),
        ),
      ),
  ]);

  const charVersionIds = charRows.map((c) => c.versionId);
  const slotRows = charVersionIds.length
    ? await db
        .select({
          versionId: characterReferenceSlots.versionId,
          slot: characterReferenceSlots.slot,
        })
        .from(characterReferenceSlots)
        .where(inArray(characterReferenceSlots.versionId, charVersionIds))
    : [];
  const masterSheetSet = new Set(
    slotRows.filter((s) => s.slot === "masterSheet").map((s) => s.versionId),
  );

  const locMap = new Map(locRows.map((l) => [l.versionId, l]));
  const charMap = new Map(charRows.map((c) => [c.versionId, c]));
  const propMap = new Map(propRows.map((p) => [p.versionId, p]));

  const allShotPropIds = board.scenes.flatMap((scene) =>
    scene.shots.map((shot) => (shot.production.props ?? []).map((p) => p.versionId)),
  );
  const ruleOfTwoProps = auditRuleOfTwoProps({
    shotPropVersionIds: allShotPropIds,
    propCatalog: propRows,
  });

  const creative = normalizeCreativeConfig(universeRow[0]?.creativeConfig);

  const sceneRows: ScriptSupervisorSceneRow[] = board.scenes.map((scene) => {
    const loc = scene.locationVersionId ? locMap.get(scene.locationVersionId) : undefined;
    const locDetails = loc?.details ?? {};
    const spatialAnchor = locDetails.spatialAnchor?.trim() ?? "";
    const motivatedLightSource = locDetails.motivatedLightSource?.trim() ?? "";
    const perspectiveMode = locDetails.perspectiveMode ?? "three_quarter";
    const environmentState = locDetails.environmentState ?? "base";
    const goldenRulesReady = Boolean(loc?.imageId && spatialAnchor && motivatedLightSource);

    const sceneCharVersionIds = [...new Set(scene.shots.flatMap((shot) => castIds(shot)))];
    const sceneChars = sceneCharVersionIds
      .map((vid) => charMap.get(vid))
      .filter((c): c is NonNullable<typeof c> => Boolean(c))
      .map((c) => {
        const storyState = c.profile?.states?.find((st) => st.storyId === board.id);
        return {
          versionId: c.versionId,
          characterId: c.characterId,
          name: c.name,
          versionLabel: c.label || "Base",
          activeOutfit: storyState?.outfit || scene.before.outfit || c.profile?.outfit || "",
          activeCondition: storyState?.condition || scene.before.condition || "",
          hasMasterSheet: masterSheetSet.has(c.versionId) || Boolean(c.imageId),
          hasVideoId: Boolean(c.profile?.videoIdAssetId),
        };
      });

    const scenePropVersionIds = [
      ...new Set(scene.shots.flatMap((s) => (s.production.props ?? []).map((p) => p.versionId))),
    ];
    const propTitles = scenePropVersionIds
      .map((vid) => propMap.get(vid)?.title)
      .filter((title): title is string => Boolean(title));

    const warnings: string[] = [];
    if (!loc) {
      warnings.push("Missing approved location reference.");
    } else {
      if (!spatialAnchor) warnings.push(`Location "${loc.name}" has no Spatial Anchor set for blocking.`);
      if (!motivatedLightSource) warnings.push(`Location "${loc.name}" lacks a Motivated Light Source.`);
    }
    for (const ch of sceneChars) {
      if (!ch.hasMasterSheet) warnings.push(`Character "${ch.name}" has no approved Master Sheet yet.`);
    }

    const approved = scene.shots.filter((s) => s.production.status === "approved").length;
    const drafts = scene.shots.filter(
      (s) => Boolean(s.production.previewVideoId || s.production.previewPictureId) && !s.production.videoId,
    ).length;
    const missingMedia = scene.shots.filter(
      (s) => !s.production.videoId && !s.production.pictureId && !s.production.previewVideoId && !s.production.previewPictureId,
    ).length;
    const contactShotLeads = scene.shots.filter((s) => Boolean(s.production.contactShotLead)).length;

    return {
      sceneId: scene.id,
      position: scene.position,
      title: scene.title,
      location: loc
        ? {
            versionId: loc.versionId,
            name: loc.name,
            environmentState,
            spatialAnchor,
            motivatedLightSource,
            perspectiveMode,
            hasImage: Boolean(loc.imageId),
            goldenRulesReady,
          }
        : null,
      characters: sceneChars,
      propTitles,
      shotsSummary: {
        total: scene.shots.length,
        approved,
        drafts,
        missingMedia,
        contactShotLeads,
      },
      stateBefore: scene.before,
      stateAfter: scene.after,
      warnings,
    };
  });

  return {
    storyId: board.id,
    storyTitle: board.title,
    universeId: board.universeId,
    masterStyleAssetId: creative.masterStyleAssetId,
    headlessSheetDefault: creative.filmmakingDefaults.headlessSheetDefault,
    ruleOfTwoProps,
    scenes: sceneRows,
  };
}
