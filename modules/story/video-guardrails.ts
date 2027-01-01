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

/**
 * Detects hidden-prop extraction (pulling an unseen item out of a bag/satchel/pocket/cloak),
 * which causes hand warping and sudden object pop-in during image-to-video generation.
 */
export function detectHiddenPropExtraction(direction: string): { risky: boolean; match?: string } {
  const pattern =
    /\b(?:pulls?\s+out|pulling\s+out|reaches?\s+into|reaching\s+into|takes?\s+out|taking\s+out|draws?|drawing|retrieves?|retrieving|fetches?|fetching|mengambil|merogoh)(?:\s+[\w'-]+){0,5}\s+(?:from\s+(?:inside\s+)?|out\s+of\s+|dari\s+(?:dalam\s+)?)?(?:(?:the|his|her|their|a|an)\s+)?(?:[\w-]+\s+)?(?:satchel|bag|pocket|pouch|backpack|cloak|coat|jacket|sleeve|tas|kantong|saku|jubah|ransel)\b/i;
  const m = pattern.exec(direction);
  if (m) return { risky: true, match: m[0].trim() };
  const alt = /\b(?:pulls?|pulling|takes?|taking)\s+(?:a|the|his|her|their)\s+(?:[\w-]+\s+)?(?:journal|book|map|letter|pendant|key|compass|dagger|knife|note|scroll|phone|vial|buku|jurnal|peta|surat|kunci)\s+out\s+of\b/i.exec(direction);
  if (alt) return { risky: true, match: alt[0].trim() };
  return { risky: false };
}

/**
 * Action-Density Duration Estimator:
 * - multiTurnPathRisk: multiple turns / compound travel path packed into <= 8s
 * - propMorphDurationRisk: complex prop opening/unfolding/transformation under 8s (or short start->end pair)
 * - staticHoldCatchupRisk: start->end pair with prolonged stillness followed by late movement (causes V6 catch-up jerk)
 */
export function estimateActionDensity(
  direction: string,
  durationSeconds: number,
  options?: { hasStartEndFrames?: boolean },
): {
  multiTurnPathRisk: boolean;
  propMorphDurationRisk: boolean;
  staticHoldCatchupRisk: boolean;
  recommendedMinSeconds: number;
} {
  const turnMatches = direction.match(
    /\b(?:turns?\s+(?:left|right|around|corner|back)|rounds?\s+(?:the\s+)?corner|walks?\s+past|crosses?|climbs?|descends?|steps?\s+through|enters?|exits?|belok|berputar|menyeberang|menaiki|menuruni|masuk\s+ke)\b/gi,
  ) ?? [];
  const sequentialClauses = direction.split(/\b(?:then|afterwards|and then|before|until|finally|lalu|kemudian|setelah itu)\b/gi).length;
  const multiTurnPathRisk =
    (turnMatches.length >= 2 && durationSeconds <= 8)
    || (turnMatches.length >= 1 && sequentialClauses >= 3 && durationSeconds <= 8);

  const complexPropAction = /\b(?:opens?|opening|unfolds?|unfolding|unbuckles?|unclasps?|transforms?|assembles?|draws?\s+and\s+opens?|membuka|membentangkan|berubah)\s+(?:the\s+|his\s+|her\s+|their\s+|a\s+)?(?:journal|book|map|scroll|letter|box|chest|locket|pendant|satchel|door|gate|buku|jurnal|peta|surat|kotak|pintu)\b/i.test(direction);
  const propMorphDurationRisk = complexPropAction && (
    (Boolean(options?.hasStartEndFrames) && durationSeconds < 10)
    || (!options?.hasStartEndFrames && durationSeconds < 6)
  );

  const staticHoldCue = /\b(?:stands?\s+still|holds?\s+(?:still|motionless|quietly)|waits?\s+(?:for|quietly)|pauses?\s+(?:for|quietly)|remains?\s+still|diam\s+(?:sejenak|tenang)|berdiri\s+diam|terdiam)\b/i.test(direction);
  const laterMotionCue = /\b(?:walks?|moves?|turns?|opens?|reaches?|lifts?|steps?|runs?|berjalan|bergerak|berbalik|membuka|melangkah)\b/i.test(direction);
  const staticHoldCatchupRisk = Boolean(options?.hasStartEndFrames) && staticHoldCue && laterMotionCue;

  const recommendedMinSeconds = Math.max(
    durationSeconds,
    multiTurnPathRisk ? 10 : 0,
    propMorphDurationRisk ? 10 : 0,
  );

  return {
    multiTurnPathRisk,
    propMorphDurationRisk,
    staticHoldCatchupRisk,
    recommendedMinSeconds,
  };
}

/**
 * One-Change Rule validator: flags prompts that combine 3+ simultaneous high-complexity deltas
 * (major camera move + multi-step body travel + intricate prop action + lighting/weather shift) in a single clip.
 */
export function detectOneChangeRuleViolation(direction: string): { violated: boolean; categories: string[] } {
  const categories: string[] = [];
  if (/\b(?:orbit|crane|whip[- ]?pan|dolly[- ]?(?:in|out)|tracking|360|pan\s+(?:left|right)|zoom)\b/i.test(direction)) {
    categories.push("camera-move");
  }
  if (/\b(?:walks?\s+(?:across|through|into|up|down)|runs?|sprints?|climbs?|turns?\s+around|crosses?|berjalan|berlari|menaiki|menyeberang)\b/i.test(direction)) {
    categories.push("body-travel");
  }
  if (/\b(?:opens?|unfolds?|unbuckles?|writes?|draws?|lights?|pours?|picks?\s+up|hands?\s+over|membuka|menulis|menyalakan|mengambil)\b/i.test(direction)) {
    categories.push("prop-manipulation");
  }
  if (/\b(?:sunset|sunrise|storm\s+breaks|lights?\s+(?:flicker|go\s+out|turn\s+on)|rain\s+starts|clouds?\s+part|hujan\s+turun|lampu\s+mati)\b/i.test(direction)) {
    categories.push("lighting-weather-shift");
  }
  return { violated: categories.length >= 3, categories };
}

/**
 * Detects direct conflicts between shot prompt text and canonical location bible details
 * (time of day, weather, interior/exterior space, dominant material).
 */
export function detectLocationDetailConflict(
  direction: string,
  location?: { description?: string; details?: Record<string, unknown> } | null,
): { conflict: boolean; before?: string; after?: string } {
  if (!location || !direction.trim()) return { conflict: false };
  const details = location.details ?? {};
  const locTime = typeof details.time === "string" ? details.time.toLowerCase() : "";
  const locWeather = typeof details.weather === "string" ? details.weather.toLowerCase() : "";
  const locSpace = typeof details.space === "string" ? details.space.toLowerCase() : "";
  const locText = `${location.description ?? ""} ${locTime} ${locWeather}`.toLowerCase();
  const prompt = direction.toLowerCase();

  // Day vs Night conflict
  const locIsDay = /\b(?:morning|noon|midday|afternoon|daylight|sunny|pagi|siang)\b/.test(locTime);
  const locIsNight = /\b(?:night|midnight|moonlit|nocturnal|malam)\b/.test(locTime);
  if (locIsDay && /\b(?:midnight|moonlit|pitch[- ]?black night|starry night|tengah malam)\b/.test(prompt)) {
    return { conflict: true, before: `location time: ${locTime}`, after: "prompt: night" };
  }
  if (locIsNight && /\b(?:bright noon|midday sun|broad daylight|terik siang)\b/.test(prompt)) {
    return { conflict: true, before: `location time: ${locTime}`, after: "prompt: midday" };
  }

  // Clear weather vs Heavy rain/snow conflict
  if (/\b(?:clear|sunny|dry|cerah|kering)\b/.test(locWeather) && /\b(?:heavy rain|thunderstorm|downpour|blizzard|hujan deras|badai)\b/.test(prompt)) {
    return { conflict: true, before: `location weather: ${locWeather}`, after: "prompt: storm/rain" };
  }

  // Interior vs Open sky conflict
  if (locSpace === "interior" && /\b(?:open sky overhead|vast horizon|wide open field|langit terbuka)\b/.test(prompt)) {
    return { conflict: true, before: "location space: interior", after: "prompt: open exterior" };
  }

  // Material contradiction (ancient stone bridge vs wooden bridge, etc.)
  if (/\b(?:stone|masonry|granite|cobblestone)\s+(?:bridge|arch|wall|floor)\b/.test(locText)
    && /\b(?:wooden|timber|bamboo)\s+(?:bridge|arch|wall|floor)\b/.test(prompt)) {
    return { conflict: true, before: "location: stone architecture", after: "prompt: wooden structure" };
  }
  if (/\b(?:wooden|timber)\s+(?:bridge|cabin|hall|floor)\b/.test(locText)
    && /\b(?:concrete|steel|glass skyscraper)\b/.test(prompt)) {
    return { conflict: true, before: "location: timber architecture", after: "prompt: concrete/steel" };
  }

  return { conflict: false };
}

function inferPostureFromText(text: string): string | undefined {
  if (/\b(?:kneeling|kneels?|berlutut)\b/i.test(text)) return "kneeling";
  if (/\b(?:crouching|crouches?|squatting|berjongkok|jongkok)\b/i.test(text)) return "crouching";
  if (/\b(?:sitting|seated|sits\s+on|duduk)\b/i.test(text)) return "sitting";
  if (/\b(?:prone|lying\s+down|lying\s+flat|berbaring|tiarap)\b/i.test(text)) return "prone";
  if (/\b(?:standing\s+tall|standing\s+upright|stands?\s+by|berdiri)\b/i.test(text)) return "standing";
  return undefined;
}

/**
 * Flags unexpected posture/scale jumps between adjacent continuous shots in the same scene
 * (e.g., kneeling in Shot 1 -> standing in Shot 2 without an explicit stand-up transition).
 */
export function detectPostureScaleDrift(
  prior: Pick<Shot, "action" | "visualPrompt" | "production">,
  current: Pick<Shot, "action" | "visualPrompt" | "production">,
): { drifted: boolean; before?: string; after?: string } {
  const beforePosture =
    prior.production.characterPosture
    ?? inferPostureFromText(`${prior.visualPrompt} ${prior.action}`);
  const afterPosture =
    current.production.characterPosture
    ?? inferPostureFromText(`${current.visualPrompt} ${current.action}`);
  if (!beforePosture || !afterPosture || beforePosture === afterPosture) {
    return { drifted: false };
  }
  // Ignore walking <-> standing or running <-> walking
  const uprightSet = new Set(["standing", "walking", "running"]);
  if (uprightSet.has(beforePosture) && uprightSet.has(afterPosture)) {
    return { drifted: false };
  }
  const currentText = `${current.visualPrompt} ${current.action} ${current.production.notes ?? ""}`;
  const hasExplicitTransition = /\b(?:stands?\s+up|rises?|gets?\s+up|kneels?\s+down|sits?\s+down|crouches?\s+down|drops?\s+to|bangkit|berdiri\s+dari|berlutut\s+ke|duduk\s+ke)\b/i.test(currentText);
  if (hasExplicitTransition) return { drifted: false };
  return { drifted: true, before: beforePosture, after: afterPosture };
}

const NATIVE_720P_STABLE_VIDEO_MODELS = new Set([
  "video-preview-4s",
  "video-happywan-draft",
  "video-omni-flash",
  "video-wan-standard",
  "video-veo-fast-8s",
]);

/**
 * Warns when requesting 1080p on video models whose native stable temporal tier is 720p,
 * where upscale passes can introduce background micro-flicker.
 */
export function checkUpscaleFlickerRisk(modelCode: string, resolution?: string): boolean {
  if (!resolution || resolution.toLowerCase() !== "1080p") return false;
  return NATIVE_720P_STABLE_VIDEO_MODELS.has(modelCode);
}

/**
 * Flags prompts asking for dense crowds or dozens of background extras in video,
 * where current diffusion models produce same-face cloning and crowd-melting artifacts.
 */
export function detectCrowdMeltingRisk(direction: string): { risky: boolean; match?: string } {
  const m = /\b(?:bustling\s+crowd|packed\s+(?:street|market|stadium|square|hall)|hundreds\s+of\s+(?:people|soldiers|extras|spectators)|dense\s+crowd|dozens\s+of\s+(?:people|villagers|bystanders)|kerumunan\s+(?:padat|ramai)|ratusan\s+orang|pasar\s+sangat\s+ramai)\b/i.exec(direction);
  return m ? { risky: true, match: m[0].trim() } : { risky: false };
}

/**
 * Flags frontal mirror / glass / calm-water reflection actions in video prompts,
 * where diffusion models often desynchronize or hallucinate mismatched reflections.
 */
export function detectReflectionPhysicsRisk(direction: string): { risky: boolean; match?: string } {
  const m = /\b(?:looks?\s+(?:into|in)\s+(?:a|the)\s+mirror|stares?\s+at\s+(?:his|her|their)\s+reflection|mirror\s+reflection|reflection\s+in\s+(?:the\s+)?(?:mirror|glass|window|water|puddle)|cermin|pantulan\s+(?:di\s+)?(?:cermin|kaca|air))\b/i.exec(direction);
  return m ? { risky: true, match: m[0].trim() } : { risky: false };
}

/**
 * Flags complex pouring liquids, shattering glass, or multi-object gravity collisions
 * where pixel-only video models often violate physical momentum or clip solids.
 */
export function detectFluidCollisionPhysicsRisk(direction: string): { risky: boolean; match?: string } {
  const m = /\b(?:pours?\s+(?:water|tea|wine|coffee|liquid)|shatters?\s+into\s+(?:pieces|shards)|splashes?\s+across|drops?\s+(?:and\s+)?breaks?|juggling|ricochets?|menuang\s+(?:air|teh|kopi)|pecah\s+berkeping|terciprat)\b/i.exec(direction);
  return m ? { risky: true, match: m[0].trim() } : { risky: false };
}

/**
 * Checks whether a shot's camera angle or framing is unsuitable for neural lip-sync
 * (side profiles, over-the-shoulder, back views, or wide shots warp jawline pixels).
 */
export function detectLipSyncAngleRisk(
  cameraAngle?: string | null,
  cameraText?: string | null,
): { risky: boolean; reason?: string } {
  const riskyAngles = new Set(["over_the_shoulder", "wide_shot", "extreme_wide", "establishing", "birds_eye", "droneshot"]);
  if (cameraAngle && riskyAngles.has(cameraAngle)) {
    return { risky: true, reason: `Camera angle "${cameraAngle.replace(/_/g, " ")}" obscures direct mouth geometry for lip-sync.` };
  }
  const combined = `${cameraAngle ?? ""} ${cameraText ?? ""}`.toLowerCase();
  if (/\b(?:side\s*profile|strict\s+profile|from\s+behind|back\s+view|over[- ]the[- ]shoulder|silhouette|tampak\s+samping|dari\s+belakang)\b/i.test(combined)) {
    return { risky: true, reason: "Side-profile or rear framing causes jawline warping during neural lip-sync; use frontal or 3/4 medium close-up." };
  }
  return { risky: false };
}

/**
 * Flags prompts asking AI video models to render readable brand logos, bottle labels, or
 * product packaging text in motion (which consistently melts/garbles across frames).
 */
export function detectLogoMeltingRisk(direction: string): { risky: boolean; match?: string } {
  const m = /\b(?:brand\s+logo|company\s+logo|product\s+label|packaging\s+text|readable\s+(?:logo|label|sign|brand)|bottle\s+label|logo\s+merek|tulisan\s+(?:kemasan|label|logo))\b/i.exec(direction);
  return m ? { risky: true, match: m[0].trim() } : { risky: false };
}

/**
 * Flags self-sabotaging negative slow-motion phrasing ("not slow motion", "no slow-mo")
 * in positive prompts — diffusion models fixate on the token "slow motion" and produce floaty video!
 */
export function detectNegativeSlowMoBackfire(direction: string): { risky: boolean; match?: string } {
  const m = /\b(?:not\s+slow[- ]?mo(?:tion)?|no\s+slow[- ]?mo(?:tion)?|without\s+slow[- ]?mo(?:tion)?|avoid\s+slow[- ]?mo(?:tion)?|jangan\s+slow[- ]?mo(?:tion)?|bukan\s+gerak\s+lambat)\b/i.exec(direction);
  return m ? { risky: true, match: m[0].trim() } : { risky: false };
}

/**
 * Flags complex spinning vehicle wheels, bicycles, or galloping quadrupeds where pixel-only
 * video diffusion frequently causes backward-spinning tires or leg-swapping glitches.
 */
export function detectVehicleAnimalMotionRisk(direction: string): { risky: boolean; match?: string } {
  const m = /\b(?:galloping\s+horse|horse\s+running|riding\s+(?:a\s+)?(?:horse|bicycle|motorcycle|motorbike)|spinning\s+wheels?|car\s+(?:speeding|driving\s+fast|drifting)|pedaling\s+(?:a\s+)?bicycle|kuda\s+berlari|mengendarai\s+(?:sepeda|motor)|roda\s+berputar)\b/i.exec(direction);
  return m ? { risky: true, match: m[0].trim() } : { risky: false };
}

/**
 * Flags pairing ultra-wide / fisheye lenses (< 28mm) with close-up portraits,
 * where AI video models exaggerate barrel distortion and warp facial proportions near edges.
 */
export function detectWideLensFaceDistortionRisk(
  cameraLens?: string | null,
  cameraAngle?: string | null,
  direction = "",
): { risky: boolean; reason?: string } {
  const wideText = `${cameraLens ?? ""} ${direction}`.toLowerCase();
  const isUltraWide = /\b(?:14mm|16mm|18mm|20mm|24mm|fisheye|ultra[- ]?wide|wide[- ]?angle\s+lens)\b/i.test(wideText);
  const isClose =
    cameraAngle === "close_up"
    || cameraAngle === "extreme_close_up"
    || cameraAngle === "medium_close_up"
    || /\b(?:close[- ]?up|portrait|tight\s+face|wajah\s+dekat)\b/i.test(direction);
  if (isUltraWide && isClose) {
    return {
      risky: true,
      reason: "Ultra-wide/fisheye lens on close-up face causes barrel warping; prefer 50mm or 85mm cinema lens.",
    };
  }
  return { risky: false };
}
