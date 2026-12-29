import type { SceneContinuitySnapshot, SceneCutGrammar, SceneState } from "@/db/schema";

export type ContinuityAxis =
  | "spatial"
  | "temporal"
  | "wardrobeProps"
  | "momentum"
  | "cameraAxis"
  | "visualAnchor";

export type BridgeIssue = {
  axis: ContinuityAxis;
  code: string;
  penalty: number;
  before?: string;
  after?: string;
  messageEn: string;
  messageId: string;
};

export type SuggestedBridgeShot = {
  title: string;
  action: string;
  visualPrompt: string;
  camera: string;
  durationMs: number;
  locationVersionId: string | null;
  characterVersionId: string | null;
  relayFromShotId: string | null;
};

export type SceneTransitionDiagnosis = {
  fromSceneId: string;
  fromScenePosition: number;
  fromSceneTitle: string;
  toSceneId: string;
  toScenePosition: number;
  toSceneTitle: string;
  smoothnessScore: number;
  severity: "smooth" | "notice" | "jump_detected";
  issues: BridgeIssue[];
  locationConnectionNote: string | null;
  suggestedCutGrammar: SceneCutGrammar;
  suggestedAudioPreLapMs: number;
  suggestedArrivalWeave: string;
  suggestedBridgeShot: SuggestedBridgeShot;
};

export type SceneBridgeNode = {
  id: string;
  position: number;
  title: string;
  summary: string;
  transition: string;
  locationVersionId: string | null;
  locationId: string | null;
  locationName: string | null;
  locationDescription: string | null;
  before: SceneState;
  after: SceneState;
  continuitySnapshot: SceneContinuitySnapshot;
  firstShot?: {
    id: string;
    title: string;
    action: string;
    camera: string;
    characterVersionId: string | null;
    pictureId: string | null;
    videoId: string | null;
    screenDirection?: string;
  } | null;
  lastShot?: {
    id: string;
    title: string;
    action: string;
    camera: string;
    characterVersionId: string | null;
    pictureId: string | null;
    videoId: string | null;
    tailFrameAssetId: string | null;
    screenDirection?: string;
  } | null;
};

const ARRIVAL_BRIDGE_KEYWORDS =
  /\b(approaches?|steps? off|walks? (?:up|toward|into|through)|pushes? open|opens? the door|crosses? the threshold|enters? from|doorway|corridor|hallway|stairs?|melangkah|membuka pintu|masuk dari|ambang pintu|menuju ruangan|turun dari jembatan)\b/i;

const DELIBERATE_CUT_KEYWORDS =
  /\b(later|next day|hours? later|meanwhile|flashback|time[- ]?skip|fade to black|dissolve|match[- ]?cut|j[- ]?cut|l[- ]?cut|keesokan|beberapa jam kemudian|sementara itu|kilas balik)\b/i;

const EXTERIOR_HINTS = /\b(bridge|street|forest|road|path|river|field|courtyard|cliff|mountain|outside|exterior|ext\.|jembatan|jalan|hutan|sungai|luar)\b/i;
const INTERIOR_HINTS = /\b(room|hall|chamber|archive|library|office|kitchen|bedroom|hallway|corridor|inside|interior|int\.|ruangan|kamar|aula|perpustakaan|dalam)\b/i;
const CLOSEUP_HINTS = /\b(extreme close|close[- ]?up|ecu|macro|wajah dekat)\b/i;
const HIGH_MOMENTUM_HINTS = /\b(sprint|run|chase|fall|flee|breathless|panic|berlari|mengejar|terengah|panik)\b/i;
const CALM_STATIC_HINTS = /\b(sit|seated|calm|sleeping|reading calmly|duduk tenang|tertidur|santai)\b/i;

function normalize(value?: string | null): string {
  return (value ?? "").trim().toLowerCase();
}

export function computeInheritedSceneState(
  previousAfter: SceneState | undefined | null,
  currentBefore: SceneState | undefined | null,
): {
  effectiveBefore: SceneState;
  inheritedKeys: string[];
  overriddenKeys: string[];
} {
  const prev = previousAfter ?? {};
  const curr = currentBefore ?? {};
  const keys = ["outfit", "props", "time", "condition", "weather", "lighting", "mood"] as const;
  const effectiveBefore: SceneState = { ...curr };
  const inheritedKeys: string[] = [];
  const overriddenKeys: string[] = [];

  for (const key of keys) {
    const prevVal = prev[key]?.trim();
    const currVal = curr[key]?.trim();
    if (!currVal && prevVal) {
      effectiveBefore[key] = prevVal;
      inheritedKeys.push(key);
    } else if (currVal && prevVal && currVal.toLowerCase() !== prevVal.toLowerCase()) {
      overriddenKeys.push(key);
    }
  }

  if (prev.custom || curr.custom) {
    const mergedCustom: Record<string, string> = { ...(curr.custom ?? {}) };
    for (const [k, v] of Object.entries(prev.custom ?? {})) {
      if (!mergedCustom[k]?.trim() && v.trim()) {
        mergedCustom[k] = v.trim();
        inheritedKeys.push(`custom.${k}`);
      } else if (mergedCustom[k]?.trim() && v.trim() && mergedCustom[k]!.trim().toLowerCase() !== v.trim().toLowerCase()) {
        overriddenKeys.push(`custom.${k}`);
      }
    }
    effectiveBefore.custom = mergedCustom;
  }

  return { effectiveBefore, inheritedKeys, overriddenKeys };
}

export function analyzeSceneTransition(
  prev: SceneBridgeNode,
  next: SceneBridgeNode,
  options?: { locationConnectionNote?: string | null },
): SceneTransitionDiagnosis {
  const issues: BridgeIssue[] = [];
  const nextCutGrammar = next.continuitySnapshot?.cutGrammar;
  const hasDeliberateCut =
    Boolean(nextCutGrammar && nextCutGrammar !== "continuous")
    || DELIBERATE_CUT_KEYWORDS.test(next.transition);

  const prevLocText = `${prev.locationName ?? ""} ${prev.summary} ${prev.lastShot?.action ?? ""}`;
  const nextLocText = `${next.locationName ?? ""} ${next.summary} ${next.firstShot?.action ?? ""}`;
  const nextFirstAction = `${next.firstShot?.action ?? ""} ${next.summary} ${next.continuitySnapshot?.bridgeArrivalNote ?? ""}`;
  const locationChanged =
    (Boolean(prev.locationVersionId) && Boolean(next.locationVersionId) && prev.locationVersionId !== next.locationVersionId)
    || (EXTERIOR_HINTS.test(prevLocText) && INTERIOR_HINTS.test(nextLocText));

  // Axis 1: Spatial / Location Jump (e.g., walking on bridge -> suddenly inside room)
  if (locationChanged && !hasDeliberateCut) {
    const hasArrivalBeat = ARRIVAL_BRIDGE_KEYWORDS.test(nextFirstAction);
    const hasSpatialLink = Boolean(options?.locationConnectionNote);
    if (!hasArrivalBeat) {
      const extToInt = EXTERIOR_HINTS.test(prevLocText) && INTERIOR_HINTS.test(nextLocText);
      issues.push({
        axis: "spatial",
        code: extToInt ? "EXTERIOR_TO_INTERIOR_TELEPORT" : "LOCATION_JUMP_NO_BRIDGE",
        penalty: extToInt ? 34 : 26,
        before: prev.locationName ?? prev.title,
        after: next.locationName ?? next.title,
        messageEn: extToInt
          ? `Abrupt exterior-to-interior jump (${prev.locationName ?? prev.title} -> ${next.locationName ?? next.title}) without an approach or doorway beat.`
          : `Scene location shifts (${prev.locationName ?? prev.title} -> ${next.locationName ?? next.title}) without a connecting spatial beat.`,
        messageId: extToInt
          ? `Lompatan mendadak dari luar ruangan ke dalam ruangan (${prev.locationName ?? prev.title} -> ${next.locationName ?? next.title}) tanpa beat pendekatan/pintu masuk.`
          : `Lokasi berpindah (${prev.locationName ?? prev.title} -> ${next.locationName ?? next.title}) tanpa adegan penghubung spasial.`,
      });
    } else if (!hasSpatialLink) {
      issues.push({
        axis: "spatial",
        code: "MISSING_LOCATION_CONNECTION",
        penalty: 10,
        before: prev.locationName ?? prev.title,
        after: next.locationName ?? next.title,
        messageEn: "Locations changed without a mapped spatial connection between them.",
        messageId: "Lokasi berubah tanpa tautan koneksi tempat (location connection) yang menjelaskan rute penghubungnya.",
      });
    }
  }

  // Axis 2: Temporal / Weather / Lighting continuity
  const prevTime = normalize(prev.after.time ?? prev.before.time);
  const nextTime = normalize(next.before.time);
  if (prevTime && nextTime && prevTime !== nextTime && !hasDeliberateCut) {
    issues.push({
      axis: "temporal",
      code: "TIME_LIGHTING_JUMP",
      penalty: 18,
      before: prev.after.time ?? prev.before.time,
      after: next.before.time,
      messageEn: `Time/lighting jumps from "${prev.after.time ?? prev.before.time}" to "${next.before.time}" without a time-skip transition.`,
      messageId: `Waktu/pencahayaan melompat dari "${prev.after.time ?? prev.before.time}" ke "${next.before.time}" tanpa penanda transisi waktu.`,
    });
  }

  for (const field of ["weather", "lighting"] as const) {
    const before = prev.after[field] ?? prev.before[field];
    const after = next.before[field];
    if (normalize(before) && normalize(after) && normalize(before) !== normalize(after) && !hasDeliberateCut) {
      issues.push({ axis: "temporal", code: `STATE_${field.toUpperCase()}_MISMATCH`, penalty: 16, before, after,
        messageEn: `${field} changes across the scene boundary.`, messageId: `${field === "weather" ? "Cuaca" : "Pencahayaan"} berubah antar-adegan.` });
    }
  }

  // Axis 3: Wardrobe & Held Props continuity
  for (const field of ["outfit", "props", "condition"] as const) {
    const prevVal = prev.after[field]?.trim();
    const nextVal = next.before[field]?.trim();
    if (prevVal && nextVal && prevVal.toLowerCase() !== nextVal.toLowerCase() && !hasDeliberateCut) {
      issues.push({
        axis: "wardrobeProps",
        code: `STATE_${field.toUpperCase()}_MISMATCH`,
        penalty: 16,
        before: prevVal,
        after: nextVal,
        messageEn: `Character ${field} changes abruptly from "${prevVal}" to "${nextVal}" across the cut.`,
        messageId: `State ${field} berubah tiba-tiba dari "${prevVal}" menjadi "${nextVal}" antar scene.`,
      });
    }
  }

  // Axis 4: Physical / Emotional Momentum continuity
  if (
    prev.lastShot
    && next.firstShot
    && HIGH_MOMENTUM_HINTS.test(prev.lastShot.action)
    && CALM_STATIC_HINTS.test(next.firstShot.action)
    && !hasDeliberateCut
  ) {
    issues.push({
      axis: "momentum",
      code: "MOMENTUM_WHIPLASH",
      penalty: 14,
      before: prev.lastShot.action.slice(0, 80),
      after: next.firstShot.action.slice(0, 80),
      messageEn: "High-energy motion at the end of the previous scene cuts abruptly into a static calm pose.",
      messageId: "Aksi berenergi tinggi di akhir scene sebelumnya tiba-tiba terpotong ke pose diam tanpa jeda peralihan.",
    });
  }

  // Axis 5: Camera Axis & Jump Cut / 180-degree rule
  if (prev.lastShot && next.firstShot) {
    if (CLOSEUP_HINTS.test(prev.lastShot.camera) && CLOSEUP_HINTS.test(next.firstShot.camera) && !locationChanged) {
      issues.push({
        axis: "cameraAxis",
        code: "CONSECUTIVE_CLOSEUP_JUMP_CUT",
        penalty: 10,
        before: prev.lastShot.camera,
        after: next.firstShot.camera,
        messageEn: "Back-to-back close-ups risk a jarring jump cut; vary shot scale or add an establishing angle.",
        messageId: "Dua close-up beruntun berisiko menghasilkan jump cut kasar; bedakan jarak kamera atau sisipkan establishing shot.",
      });
    }
    if (
      prev.lastShot.screenDirection
      && next.firstShot.screenDirection
      && ((prev.lastShot.screenDirection === "left-to-right" && next.firstShot.screenDirection === "right-to-left")
        || (prev.lastShot.screenDirection === "right-to-left" && next.firstShot.screenDirection === "left-to-right"))
    ) {
      issues.push({
        axis: "cameraAxis",
        code: "SCREEN_DIRECTION_REVERSAL",
        penalty: 12,
        before: prev.lastShot.screenDirection,
        after: next.firstShot.screenDirection,
        messageEn: "Screen movement direction reverses across the cut (180-degree rule violation).",
        messageId: "Arah gerak karakter berbalik mendadak lintas scene (melanggar aturan 180 derajat).",
      });
    }
  }

  // Axis 6: Visual Anchor / Last-Frame Relay readiness
  if (prev.lastShot && !prev.lastShot.tailFrameAssetId && !prev.lastShot.pictureId) {
    issues.push({
      axis: "visualAnchor",
      code: "MISSING_PREVIOUS_VISUAL_ANCHOR",
      penalty: 10,
      messageEn: "Previous scene's closing shot has no approved visual frame yet to anchor lighting & wardrobe continuity.",
      messageId: "Shot penutup scene sebelumnya belum memiliki visual/tail-frame sebagai jangkar pencahayaan & kostum.",
    });
  }

  const totalPenalty = issues.reduce((sum, item) => sum + item.penalty, 0);
  const smoothnessScore = Math.max(0, Math.min(100, 100 - totalPenalty));
  const severity =
    smoothnessScore >= 80 ? "smooth" : smoothnessScore >= 60 ? "notice" : "jump_detected";

  const prevLocLabel = prev.locationName || prev.title;
  const nextLocLabel = next.locationName || next.title;
  const inherited = computeInheritedSceneState(prev.after, next.before).effectiveBefore;
  const carryOutfit = prev.after.outfit?.trim() || inherited.outfit;
  const carryProps = prev.after.props?.trim() || inherited.props;
  const carryTime = prev.after.time?.trim() || inherited.time;
  const carryWeather = prev.after.weather?.trim() || inherited.weather;
  const carryDetails = [
    carryOutfit && `wearing ${carryOutfit}`,
    carryProps && `carrying ${carryProps}`,
    carryTime && `under ${carryTime} lighting`,
    carryWeather && `in ${carryWeather}`,
  ].filter(Boolean).join(", ");

  const connectionClause = options?.locationConnectionNote
    ? `Following the route (${options.locationConnectionNote}), `
    : "";

  const suggestedArrivalWeave = [
    `Directly continuing from Scene ${prev.position} (${prevLocLabel}): ${connectionClause}the subject has just finished "${prev.lastShot?.action ?? prev.summary}"`,
    carryDetails ? `still ${carryDetails}` : "",
    `and now smoothly transitions into ${nextLocLabel} (${next.firstShot?.action ?? next.summary}), keeping consistent silhouette, wardrobe moisture/texture, and natural light transition across the threshold.`,
  ].filter(Boolean).join(" ");

  const suggestedBridgeShot: SuggestedBridgeShot = {
    title: `Bridge: ${prevLocLabel} -> ${nextLocLabel}`.slice(0, 120),
    action: `${connectionClause}Smooth connective beat bridging Scene ${prev.position} (${prevLocLabel}) into Scene ${next.position} (${nextLocLabel}): subject moves off ${prevLocLabel} and reaches the entrance threshold of ${nextLocLabel}${carryDetails ? ` (${carryDetails})` : ""}, establishing clear spatial continuity before entering.`,
    visualPrompt: `Cinematic over-the-shoulder tracking bridge shot continuing seamlessly from ${prevLocLabel} toward the doorway/threshold of ${nextLocLabel}${carryDetails ? `, subject ${carryDetails}` : ""}. Preserve exact character likeness, coat/outfit texture, and ambient light transition from exterior into interior threshold, smooth steadicam push-in, 35mm lens.`,
    camera: "Medium over-the-shoulder tracking shot, smooth steadicam push-in toward entrance threshold, 35mm lens",
    durationMs: 5000,
    locationVersionId: next.locationVersionId ?? prev.locationVersionId,
    characterVersionId: next.firstShot?.characterVersionId ?? prev.lastShot?.characterVersionId ?? null,
    relayFromShotId: prev.lastShot?.id ?? null,
  };

  const suggestedCutGrammar: SceneCutGrammar =
    locationChanged
      ? (EXTERIOR_HINTS.test(prevLocText) && INTERIOR_HINTS.test(nextLocText) ? "j-cut" : "dissolve")
      : issues.some((i) => i.axis === "temporal")
        ? "time-skip"
        : "continuous";

  return {
    fromSceneId: prev.id,
    fromScenePosition: prev.position,
    fromSceneTitle: prev.title,
    toSceneId: next.id,
    toScenePosition: next.position,
    toSceneTitle: next.title,
    smoothnessScore,
    severity,
    issues,
    locationConnectionNote: options?.locationConnectionNote ?? null,
    suggestedCutGrammar,
    suggestedAudioPreLapMs: suggestedCutGrammar === "j-cut" ? 800 : 0,
    suggestedArrivalWeave,
    suggestedBridgeShot,
  };
}

export type RuleOfTwoPropFinding = {
  propVersionId: string;
  recordId: string;
  title: string;
  appearanceCount: number;
  hasApprovedSheet: boolean;
  needsPropSheet: boolean;
};

/**
 * Rule of 2+ Props Audit: any prop appearing in 2 or more shots across a story
 * MUST have an approved multi-angle prop sheet to prevent hand-merging and shape morphing.
 */
export function auditRuleOfTwoProps(input: {
  shotPropVersionIds: ReadonlyArray<ReadonlyArray<string>>;
  propCatalog: ReadonlyArray<{
    versionId: string;
    recordId: string;
    title: string;
    referenceId: string | null;
    approvedAt: Date | string | null;
  }>;
}): RuleOfTwoPropFinding[] {
  const counts = new Map<string, number>();
  for (const propList of input.shotPropVersionIds) {
    const uniqueInShot = new Set(propList);
    for (const id of uniqueInShot) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  const byVersion = new Map(input.propCatalog.map((p) => [p.versionId, p]));
  const findings: RuleOfTwoPropFinding[] = [];
  for (const [propVersionId, appearanceCount] of counts.entries()) {
    if (appearanceCount < 2) continue;
    const meta = byVersion.get(propVersionId);
    const hasApprovedSheet = Boolean(meta?.referenceId && meta?.approvedAt);
    findings.push({
      propVersionId,
      recordId: meta?.recordId ?? propVersionId,
      title: meta?.title ?? "Unnamed Prop",
      appearanceCount,
      hasApprovedSheet,
      needsPropSheet: !hasApprovedSheet,
    });
  }
  return findings.sort((a, b) => Number(b.needsPropSheet) - Number(a.needsPropSheet) || b.appearanceCount - a.appearanceCount);
}
