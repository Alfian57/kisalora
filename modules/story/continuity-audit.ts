import "server-only";
import { eq } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { locationConnections, locations, locationVersions } from "@/db/schema";
import {
  analyzeSceneTransition,
  type SceneBridgeNode,
  type SceneTransitionDiagnosis,
} from "@/modules/story/continuity-bridge";
import { readStoryboard } from "@/modules/story/service";
import {
  propChanges,
  screenDirectionReversed,
  shotCastChanged,
  shotScreenDirection,
} from "@/modules/story/video-guardrails";

export type ShotTransitionIssueCode =
  | "castTransition"
  | "screenDirection"
  | "propDiscontinuity"
  | "lighting";

export type StoryContinuityAuditResult = {
  storyId: string;
  sceneCount: number;
  overallScore: number;
  jumpCount: number;
  transitions: SceneTransitionDiagnosis[];
  shotTransitions: Array<{
    fromShotId: string;
    toShotId: string;
    issues: ShotTransitionIssueCode[];
  }>;
};

/**
 * Deterministic 0-credit 6-axis Scene Continuity Bridge & Shot Transition audit.
 * Shared by GET /api/v1/stories/:id/continuity-audit and MCP `run_continuity_audit`.
 */
export async function auditStoryContinuity(
  actorId: string,
  storyId: string,
): Promise<StoryContinuityAuditResult> {
  const board = await readStoryboard(actorId, storyId);
  const db = getDatabase();

  const [locRows, connRows] = await Promise.all([
    db
      .select({
        versionId: locationVersions.id,
        locationId: locations.id,
        name: locations.name,
        description: locationVersions.description,
      })
      .from(locationVersions)
      .innerJoin(locations, eq(locations.id, locationVersions.locationId))
      .where(eq(locations.universeId, board.universeId)),
    db
      .select({
        sourceLocationId: locationConnections.sourceLocationId,
        targetLocationId: locationConnections.targetLocationId,
        direction: locationConnections.direction,
        label: locationConnections.label,
        travelTime: locationConnections.travelTime,
        description: locationConnections.description,
      })
      .from(locationConnections)
      .where(eq(locationConnections.universeId, board.universeId)),
  ]);

  const locByVersion = new Map(locRows.map((row) => [row.versionId, row]));
  const findConnection = (fromLocId: string | null, toLocId: string | null): string | null => {
    if (!fromLocId || !toLocId || fromLocId === toLocId) return null;
    const match = connRows.find(
      (c) =>
        (c.sourceLocationId === fromLocId && c.targetLocationId === toLocId)
        || (c.sourceLocationId === toLocId && c.targetLocationId === fromLocId && c.direction === "mutual"),
    );
    if (!match) return null;
    return [match.label, match.travelTime, match.description].filter(Boolean).join(" · ");
  };

  const nodes: SceneBridgeNode[] = board.scenes.map((scene) => {
    const loc = scene.locationVersionId ? locByVersion.get(scene.locationVersionId) : undefined;
    const first = scene.shots[0];
    const last = scene.shots.at(-1);
    return {
      id: scene.id,
      position: scene.position,
      title: scene.title,
      summary: scene.summary,
      transition: scene.transition,
      locationVersionId: scene.locationVersionId,
      locationId: loc?.locationId ?? null,
      locationName: loc?.name ?? null,
      locationDescription: loc?.description ?? null,
      before: scene.before,
      after: scene.after,
      continuitySnapshot: scene.continuitySnapshot ?? {},
      firstShot: first
        ? {
            id: first.id,
            title: first.title,
            action: first.action,
            camera: first.camera,
            characterVersionId: first.characterVersionId,
            pictureId: first.production.pictureId ?? null,
            videoId: first.production.videoId ?? null,
            screenDirection: shotScreenDirection(first),
          }
        : null,
      lastShot: last
        ? {
            id: last.id,
            title: last.title,
            action: last.action,
            camera: last.camera,
            characterVersionId: last.characterVersionId,
            pictureId: last.production.pictureId ?? null,
            videoId: last.production.videoId ?? null,
            tailFrameAssetId: last.tailFrameAssetId ?? null,
            screenDirection: shotScreenDirection(last),
          }
        : null,
    };
  });

  const transitions: SceneTransitionDiagnosis[] = [];
  for (let i = 1; i < nodes.length; i += 1) {
    const prev = nodes[i - 1]!;
    const next = nodes[i]!;
    transitions.push(
      analyzeSceneTransition(prev, next, {
        locationConnectionNote: findConnection(prev.locationId, next.locationId),
      }),
    );
  }

  const overallScore = transitions.length > 0
    ? Math.round(transitions.reduce((sum, item) => sum + item.smoothnessScore, 0) / transitions.length)
    : 100;
  const jumpCount = transitions.filter((t) => t.severity === "jump_detected").length;

  const orderedShots = board.scenes.flatMap((scene) => scene.shots);
  const shotTransitions = orderedShots.slice(1).flatMap((shot, index) => {
    const prior = orderedShots[index]!;
    const issues: ShotTransitionIssueCode[] = [
      shotCastChanged(prior, shot) ? "castTransition" as const : null,
      screenDirectionReversed(shotScreenDirection(prior), shotScreenDirection(shot)) ? "screenDirection" as const : null,
      propChanges(prior, shot).length ? "propDiscontinuity" as const : null,
      prior.production.lighting && shot.production.lighting
        && prior.production.lighting.trim().toLowerCase() !== shot.production.lighting.trim().toLowerCase()
        ? "lighting" as const
        : null,
    ].filter((issue): issue is ShotTransitionIssueCode => issue !== null);
    return issues.length ? [{ fromShotId: prior.id, toShotId: shot.id, issues }] : [];
  });

  return {
    storyId: board.id,
    sceneCount: board.scenes.length,
    overallScore,
    jumpCount,
    transitions,
    shotTransitions,
  };
}
