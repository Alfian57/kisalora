import type { SceneState, scenes, shots } from "@/db/schema";
import { castIds } from "./production";

export const MAX_RELAY_GENERATIONS = 3;
export const MAX_AUTO_FREEZE_MS = 500;

type Shot = typeof shots.$inferSelect;
type Scene = Pick<typeof scenes.$inferSelect, "id" | "locationVersionId" | "before" | "after" | "continuitySnapshot" | "transition">;

const normalize = (value?: string | null) => (value ?? "").trim().toLowerCase();
const sameSet = (a: string[], b: string[]) => [...new Set(a)].sort().join("|") === [...new Set(b)].sort().join("|");

export function shotScreenDirection(shot: Pick<Shot, "production" | "continuityMeta"> & Partial<Pick<Shot, "camera">>) {
  const explicit = shot.production?.screenDirection ?? shot.continuityMeta?.screenDirection;
  if (explicit) return explicit;
  const camera = [shot.camera, shot.production?.movement].filter(Boolean).join(" ");
  if (/\b(?:left[- ]to[- ]right|kiri ke kanan)\b/i.test(camera)) return "left-to-right";
  if (/\b(?:right[- ]to[- ]left|kanan ke kiri)\b/i.test(camera)) return "right-to-left";
  if (/\b(?:toward camera|menuju kamera)\b/i.test(camera)) return "toward-camera";
  if (/\b(?:away from camera|menjauhi kamera)\b/i.test(camera)) return "away-from-camera";
  return undefined;
}

export function screenDirectionReversed(before?: string, after?: string) {
  return (before === "left-to-right" && after === "right-to-left")
    || (before === "right-to-left" && after === "left-to-right")
    || (before === "toward-camera" && after === "away-from-camera")
    || (before === "away-from-camera" && after === "toward-camera");
}

export function shotCamera(shot: Pick<Shot, "camera" | "production">) {
  return [shot.camera, shot.production.framing, shot.production.movement].filter(Boolean).join(" ");
}

export function cameraScale(text: string) {
  if (/\b(macro|extreme close[- ]?up|ecu|close[- ]?up|jarak dekat)\b/i.test(text)) return "close";
  if (/\b(wide|establishing|long shot|full body|lebar)\b/i.test(text)) return "wide";
  if (/\b(medium|over[- ]?the[- ]?shoulder|ots|sedang)\b/i.test(text)) return "medium";
  return null;
}

export function extremeCameraChange(before: string, after: string) {
  const first = cameraScale(before);
  const next = cameraScale(after);
  return (first === "wide" && next === "close") || (first === "close" && next === "wide")
    || (/\b(back view|from behind|rear|belakang)\b/i.test(before) && /\b(front view|face|frontal|depan)\b/i.test(after))
    || (/\b(front view|frontal|depan)\b/i.test(before) && /\b(back view|from behind|rear|belakang)\b/i.test(after));
}

export function stateDifferences(before: SceneState, after: SceneState) {
  return (["outfit", "props", "time", "condition", "weather", "lighting"] as const)
    .filter((field) => normalize(before[field]) && normalize(after[field]) && normalize(before[field]) !== normalize(after[field]));
}

export function propChanges(prior: Shot, current: Shot) {
  const previous = new Map((prior.production.props ?? []).map((p) => [p.versionId, p]));
  const next = new Map((current.production.props ?? []).map((p) => [p.versionId, p]));
  return [...new Set([...previous.keys(), ...next.keys()])].filter((id) => {
    const a = previous.get(id);
    const b = next.get(id);
    return !a || !b || a.ownerId !== b.ownerId || normalize(a.condition) !== normalize(b.condition);
  });
}

export function shotCastChanged(prior: Shot, current: Shot) {
  return !sameSet(castIds(prior), castIds(current));
}

export function relayCompatible(prior: Shot, current: Shot, previousScene: Scene, currentScene: Scene) {
  if (prior.production.status !== "approved" || shotCastChanged(prior, current)) return false;
  if (previousScene.locationVersionId !== currentScene.locationVersionId) return false;
  if (previousScene.id !== currentScene.id) {
    if (!currentScene.locationVersionId || (currentScene.continuitySnapshot.cutGrammar && currentScene.continuitySnapshot.cutGrammar !== "continuous")) return false;
    if (/\b(?:cut|dissolve|fade|time[- ]?skip|later|meanwhile|flashback|keesokan|kilas balik)\b/i.test(currentScene.transition)) return false;
    if (stateDifferences(previousScene.after, currentScene.before).length) return false;
  }
  if (propChanges(prior, current).length) return false;
  if (normalize(prior.production.lighting) !== normalize(current.production.lighting)) return false;
  if (screenDirectionReversed(shotScreenDirection(prior), shotScreenDirection(current))) return false;
  const before = shotCamera(prior);
  const after = shotCamera(current);
  const beforeScale = cameraScale(before);
  const afterScale = cameraScale(after);
  return !extremeCameraChange(before, after)
    && (normalize(before) === normalize(after) || Boolean(beforeScale && beforeScale === afterScale));
}

export function estimateSpeechMs(text: string, language = "en", speed = 1) {
  const words = text.trim().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu)?.length ?? 0;
  if (!words) return 0;
  const rate = language.toLowerCase().startsWith("id") ? 2.3 : 2.5;
  return Math.ceil(300 + words / (rate * speed) * 1000);
}

export function isNarrator(speaker: string) {
  return ["narrator", "narator"].includes(normalize(speaker));
}

export function motionRisks(direction: string, durationSeconds: number) {
  const complex = direction.split(/\b(?:then|afterwards|and then|lalu|kemudian|setelah itu)\b/gi).length >= 3;
  const extreme = /\b(?:360|180)[- ]?(?:degree|degrees|derajat|°)|\b(?:wide|establishing)\b.{0,100}\b(?:macro|extreme close[- ]?up)\b/i.test(direction);
  const shortAction = /\b(?:blinks?|blinking|nods?|nodding|glances?|glancing|smiles?|smiling|winks?|winking|kedip|berkedip|mengangguk|melirik|tersenyum)\b/i.test(direction);
  return { complex, extreme, freeze: durationSeconds >= 8 && shortAction && !complex };
}
