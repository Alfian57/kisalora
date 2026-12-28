import type { ContextSourceRef } from "@/db/schema";
import type { ModelKind } from "@/modules/generation/model-registry";
import {
  applyModelPromptSkill,
  type FlashbackCue,
  type MicroBeatsInput,
} from "./model-prompt-skills";
import type { UniverseRagContext } from "./rag";

export type PromptFeature =
  | "general"
  | "character"
  | "world"
  | "place"
  | "scene"
  | "shot"
  | "editor"
  | "audio-lab"
  | "trailer";

export type CompiledPrompt = {
  compiledPrompt: string;
  negativePrompt: string;
  systemPrompt: string;
  sources: ContextSourceRef[];
  harnessVersion: string;
};

export const PROMPT_HARNESS_VERSION = "kisalora-harness-v5";

export function estimatePromptTokens(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

const slotDirectives: Record<string, string> = {
  masterSheet:
    "3-Panel Headless-Body Character Reference Sheet on a clean neutral #808080 matte gray studio backdrop in a single 16:9 image: Panel 1 (left third) High-Resolution Face Close-Up portrait with natural skin pores, subtle human asymmetry, and 2 micro-expression callouts; Panel 2 (center third) Full-Body Front View cropped cleanly BELOW THE NECK (HEADLESS, no face/head shown) displaying exact outfit tailoring, posture, and silhouette; Panel 3 (right third) Full-Body Back View cropped cleanly BELOW THE NECK (HEADLESS, no head shown) displaying back outfit seams and silhouette; forces video models to pull facial detail strictly from Panel 1; even studio lighting, zero text labels or watermarks",
  masterSheetClassic:
    "All-in-one professional character design turnaround sheet in a single 16:9 image on a clean neutral studio backdrop: left/center showing aligned full-body Front, Back, Left Side Profile, and Three-Quarter views in neutral A-pose with identical proportions, hair, and outfit seams; right panel showing crisp Face Close-up plus 3 key facial expressions (calm, determined, surprised) and core wardrobe texture callouts; even studio lighting, no text labels or watermarks",
  accessoriesSheet:
    "Single consolidated character accessories and signature gear callout sheet on a clean neutral studio backdrop: arrange ALL listed items neatly separated in an organized flat-lay/grid layout with matching art style, material textures, metal/fabric finishes, and scale consistency; crisp studio lighting, no text labels or watermarks",
  lookbookSheet:
    "Single 16:9 multi-panel character lookbook sheet on a clean neutral studio backdrop showing the exact same character in each requested alternate outfit/look arranged side-by-side in clean equal grid panels, preserving identical face, hair, and body proportions across every panel, no text labels or watermarks",
  propsSheet:
    "Single consolidated 16:9 studio prop reference sheet arranging ALL listed universe props neatly in equal grid panels on a neutral studio backdrop, crisp materials, silhouette clarity, consistent art style, no text labels or watermarks",
  locationMultiAngle:
    "Single 16:9 multi-angle environment concept sheet on clean borders showing 3 cohesive views of the exact same location: large 3/4-angle Wide Establishing shot with clear Spatial Anchor and Motivated Lighting, Mid-level Interior/Walkway angle, and Reverse/Back view for 3D room continuity, unified weather and palette, no text labels or watermarks",
  castingFunnel4:
    "2x2 grid character face casting sheet on a clean neutral #808080 gray studio backdrop showing 4 distinct realistic facial identity variations (subtle natural asymmetry, authentic skin texture, distinct eyebrows/jawline/hair silhouettes), crisp close-up portraits, zero text labels or watermarks",
  supportingLineup:
    "Single 16:9 studio supporting-cast group lineup sheet on a clean neutral #808080 gray backdrop showing all listed secondary characters standing side by side at relative heights wearing cohesive world-matched costumes and inheriting the exact Master Style Anchor texture and lighting, zero text labels",
  grayClayLayout:
    "Pure untextured matte #808080 gray clay 3D architectural maquette render of the location from a 3/4 perspective (NOT flat dead-on): establish clear spatial depth, dominant Spatial Anchor landmark geometry, and directional key-light shadows with zero color, zero textures, and zero clutter",
  locationTexturedFromClay:
    "Transform the exact 3D geometry, 3/4 camera angle, and Spatial Anchor proportions of the gray-clay reference into a photorealistic/cinematic finished environment with rich tactile materials, motivated natural lighting, realistic depth of field, and zero CGI plastic sheen",
  characterVideoId:
    "2-panel split-screen Character Video ID reference on a clean neutral #808080 gray backdrop: Left panel shows close-up of the character speaking naturally with authentic facial micro-expressions and lip movement; Right panel shows full-body character silently turning 180 degrees with signature posture and natural cloth sway; stable studio lighting",
  propMechanicsVideo:
    "Clean neutral studio macro demonstration clip showing the prop's exact physical mechanism in smooth slow-to-normal motion (Contact -> Draw -> Release), stable rigid geometry, zero morphing or hand fusion",
  front: "full-body front view turnaround, neutral standing A-pose, facing directly forward, clear facial features, balanced lighting, plain studio backdrop",
  back: "full-body rear back view turnaround matching the exact silhouette, hair length, outerwear, back accessories, and outfit seams from the front reference, plain studio backdrop",
  sideLeft: "full-body left side profile turnaround view, exact height proportions, posture, nose/chin silhouette, and side outfit layering matching front reference, plain studio backdrop",
  sideRight: "full-body right side profile turnaround view, exact height proportions, posture, and side accessories matching front reference, plain studio backdrop",
  threeQuarter: "three-quarter 45-degree character turnaround portrait, expressive natural posture, preserving face and outfit continuity",
  faceDetail: "extreme close-up face study and micro-detail sheet, eyes, eyebrows, skin texture, hair strands, scars or freckles, ear jewelry, exact likeness consistency",
  bodyDetail: "anatomical proportion and body detail reference sheet, hands, footwear, posture notes, distinctive scars/marks/tattoos, consistent build",
  outfitDetail: "wardrobe, fabric texture, fastenings, accessories, and signature item close-up detail sheet matching canonical appearance",
  expression: "character expression sheet showing calm, determined, surprised, and warm emotions with identical facial structure",
  pose: "dynamic signature action pose maintaining exact face, body proportions, and outfit continuity",
};

const defaultVisualHarnessByFeature: Record<PromptFeature, string> = {
  character:
    "Cohesive character design visual matching the project genre and visual bible, anatomically consistent proportions, crisp readable silhouette, tactile fabric textures, soft directional studio lighting.",
  place:
    "Atmospheric environment frame with clear spatial depth and leading lines, grounded practical lighting and weather, cohesive production design, no foreground text.",
  world:
    "Evocative production design frame with tactile materials and authentic motifs, clean lighting, cohesive color harmony matching the universe style.",
  scene:
    "Cinematic film still composition with crisp subject-background separation, motivated lighting, natural depth of field, emotionally legible staging.",
  shot:
    "Cinematic movie frame preserving exact character likeness, wardrobe seams, held props, and lighting continuity from prior shots; natural camera optics and unified color grade.",
  editor:
    "Cinematic visual frame ready for multi-track timeline editing, balanced headroom and consistent exposure/color palette.",
  "audio-lab":
    "Studio-grade acoustic design matching the universe mood, clean spatial staging, expressive vocal or musical clarity.",
  trailer:
    "High-impact commercial trailer keyframe with bold silhouette contrast, dynamic motion energy, and crisp visual focal point.",
  general:
    "Cohesive high-craft visual matching project direction, grounded lighting, rich textures, clean composition.",
};

function sanitizeText(value: string, maxChars = 1800): string {
  return value
    .replace(/<\|[^|<>]{1,40}\|>/g, " ")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxChars);
}

function readStringField(obj: Record<string, unknown>, key: string): string {
  const value = obj[key];
  return typeof value === "string" ? sanitizeText(value, 280) : "";
}

function extractAvoidList(context: UniverseRagContext, userNegativePrompt?: string): string[] {
  const avoids: string[] = [];
  if (userNegativePrompt?.trim()) {
    avoids.push(sanitizeText(userNegativePrompt, 400));
  }
  const styleDetails = context.style?.details;
  if (styleDetails) {
    const constraints = readStringField(styleDetails, "constraints");
    if (constraints) avoids.push(constraints);
  }
  const styleProfile = context.style?.profile;
  if (styleProfile && typeof styleProfile.sections === "object" && styleProfile.sections !== null) {
    const sections = styleProfile.sections as Record<string, unknown>;
    const avoid = readStringField(sections, "avoidList");
    if (avoid) avoids.push(avoid);
  }
  for (const ch of context.characters) {
    const constraints = readStringField(ch.profile, "constraints");
    if (constraints) avoids.push(constraints);
  }
  for (const loc of context.locations) {
    const constraints = readStringField(loc.details, "constraints");
    if (constraints) avoids.push(constraints);
  }
  avoids.push(
    "sudden outfit change",
    "face drift",
    "lighting mismatch",
    "watermarks",
    "ui overlays",
    "corrupted anatomy",
    "extra limbs",
    "blurry text artifacts",
  );
  return [...new Set(avoids.map((item) => item.trim()).filter(Boolean))];
}

function dedupeClauses(items: string[]): string[] {
  const out: string[] = [];
  const seenNormalized: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const norm = trimmed.toLowerCase().replace(/[^a-z0-9\p{L}\s]/gu, "").replace(/\s+/g, " ").trim();
    if (!norm) continue;
    // Skip clause if it is already substantially contained inside an earlier clause
    const valuePart = norm.includes(" ") ? norm.replace(/^[a-z]+\s+/, "") : norm;
    if (seenNormalized.some((prev) => prev.includes(norm) || (valuePart.length >= 12 && prev.includes(valuePart)))) {
      continue;
    }
    // If this richer clause completely supersedes an earlier shorter clause, replace it
    const supersededIdx = seenNormalized.findIndex((prev) => prev.length >= 16 && norm.includes(prev));
    if (supersededIdx >= 0) {
      seenNormalized[supersededIdx] = norm;
      out[supersededIdx] = trimmed;
      continue;
    }
    seenNormalized.push(norm);
    out.push(trimmed);
  }
  return out;
}

function formatCharacterBlock(
  ch: UniverseRagContext["characters"][number],
  options: { targetSlot?: string; kind: ModelKind; multiCharacter: boolean },
): string {
  const { targetSlot, kind, multiCharacter } = options;
  const isVisual = kind === "image" || kind === "video";
  const orderedSlots = [...ch.slots]
    .filter((s) => Boolean(s.notes?.trim()))
    .sort((a, b) => (a.slot === targetSlot ? -1 : b.slot === targetSlot ? 1 : 0));
  const slotNotesText = orderedSlots
    .slice(0, isVisual ? 2 : 4)
    .map((s) => `${s.slot}: ${sanitizeText(s.notes, 140)}`)
    .join("; ");
  const rawAccessoryItems = Array.isArray(ch.profile.accessoryItems)
    ? ch.profile.accessoryItems.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    : [];
  const combinedAccessories = [
    ...rawAccessoryItems,
    readStringField(ch.profile, "accessories"),
  ].filter(Boolean).join(", ");

  const rawParts = [
    `Char "${ch.name}"`,
    sanitizeText(ch.identity, isVisual ? 180 : 260),
    sanitizeText(ch.appearance, isVisual ? 180 : 220),
    readStringField(ch.profile, "age") && `age: ${readStringField(ch.profile, "age")}`,
    readStringField(ch.profile, "species") && `species: ${readStringField(ch.profile, "species")}`,
    readStringField(ch.profile, "build") && `build: ${readStringField(ch.profile, "build")}`,
    readStringField(ch.profile, "face") && `face: ${readStringField(ch.profile, "face")}`,
    readStringField(ch.profile, "hair") && `hair: ${readStringField(ch.profile, "hair")}`,
    readStringField(ch.profile, "marks") && `marks: ${readStringField(ch.profile, "marks")}`,
    readStringField(ch.profile, "outfit") && `outfit: ${readStringField(ch.profile, "outfit")}`,
    combinedAccessories && `accessories: ${sanitizeText(combinedAccessories, 260)}`,
    readStringField(ch.profile, "activeEmotion") && `emotion: ${readStringField(ch.profile, "activeEmotion")}`,
    readStringField(ch.profile, "activeCondition") && `condition: ${readStringField(ch.profile, "activeCondition")}`,
    !isVisual && readStringField(ch.persona, "archetype") ? `archetype: ${readStringField(ch.persona, "archetype")}` : "",
    slotNotesText ? `notes: ${slotNotesText}` : "",
    (!isVisual || multiCharacter) && ch.relationships.length > 0
      ? `relations: ${ch.relationships.slice(0, isVisual ? 2 : 3).join("; ")}`
      : "",
  ].filter(Boolean);
  return dedupeClauses(rawParts).join(". ");
}

function formatLocationBlock(loc: UniverseRagContext["locations"][number]): string {
  const parts = [
    `Location "${loc.name}"`,
    sanitizeText(loc.description, 260),
    readStringField(loc.details, "spatialAnchor") && `spatial anchor: ${readStringField(loc.details, "spatialAnchor")}`,
    readStringField(loc.details, "motivatedLightSource") && `motivated light: ${readStringField(loc.details, "motivatedLightSource")}`,
    readStringField(loc.details, "perspectiveMode") && `perspective: ${readStringField(loc.details, "perspectiveMode")}`,
    readStringField(loc.details, "environmentState") && `env state: ${readStringField(loc.details, "environmentState")}`,
    readStringField(loc.details, "space") && `space: ${readStringField(loc.details, "space")}`,
    readStringField(loc.details, "landmarks") && `landmarks: ${readStringField(loc.details, "landmarks")}`,
    readStringField(loc.details, "time") && `time: ${readStringField(loc.details, "time")}`,
    readStringField(loc.details, "weather") && `weather: ${readStringField(loc.details, "weather")}`,
    readStringField(loc.details, "lighting") && `lighting: ${readStringField(loc.details, "lighting")}`,
    readStringField(loc.placeProfile, "atmosphere") && `atmosphere: ${readStringField(loc.placeProfile, "atmosphere")}`,
    readStringField(loc.placeProfile, "architecture") && `architecture: ${readStringField(loc.placeProfile, "architecture")}`,
    loc.connections.length > 0 ? `spatial routes: ${loc.connections.slice(0, 3).join("; ")}` : "",
  ].filter(Boolean);
  return parts.join(". ");
}

/**
 * Token-priority single-pass prompt compiler (v5):
 * Orders blocks strictly from highest visual impact to background context so
 * length-capped models (2000-2500 chars) NEVER truncate core shot action or continuity anchors.
 */
export function compilePromptWithHarness(input: {
  feature: PromptFeature;
  kind: ModelKind;
  modelCode?: string;
  userPrompt?: string;
  userNegativePrompt?: string;
  continuityAnchor?: string;
  targetSlot?: string;
  context: UniverseRagContext;
  maxLength?: number;
  supportsNegativePrompt?: boolean;
  enhanceVisualPromptEn?: boolean;
  videoDirection?: string;
  nativeAudio?: boolean;
  audioDriven?: boolean;
  hasSceneFrame?: boolean;
  hasVideoReference?: boolean;
  organicRealism?: boolean;
  blocking?: string;
  microBeats?: MicroBeatsInput;
  flashbackCue?: FlashbackCue;
  contactShotLead?: boolean;
  durationSeconds?: number;
}): CompiledPrompt {
  const { feature, kind, targetSlot, context } = input;
  const maxLength = Math.max(1, input.maxLength ?? 2_400);
  const userText = sanitizeText(input.userPrompt ?? "", 4_000);
  const continuityText = sanitizeText(input.continuityAnchor ?? context.continuityAnchor ?? "", 1_200);
  const primaryLoc = context.locations[0];
  const spatialAnchor = primaryLoc ? readStringField(primaryLoc.details, "spatialAnchor") : "";
  const motivatedLightSource = primaryLoc ? readStringField(primaryLoc.details, "motivatedLightSource") : "";

  const modelSkill = kind === "image" || kind === "video"
    ? applyModelPromptSkill({
        modelCode: input.modelCode,
        kind,
        blocking: input.blocking,
        spatialAnchor: spatialAnchor || undefined,
        motivatedLightSource: motivatedLightSource || undefined,
        microBeats: input.microBeats,
        flashbackCue: input.flashbackCue,
        contactShotLead: input.contactShotLead,
        organicRealism: input.organicRealism,
        durationSeconds: input.durationSeconds,
        hasVideoReference: input.hasVideoReference,
      })
    : null;

  const prioritizedBlocks: string[] = [];

  // PRIORITY 1: Core Shot / Action / Camera Direction (NEVER placed at end!)
  if (targetSlot && slotDirectives[targetSlot]) {
    prioritizedBlocks.push(`Sheet (${targetSlot}): ${slotDirectives[targetSlot]}.`);
  }
  if (userText) {
    prioritizedBlocks.push(
      input.enhanceVisualPromptEn && context.projectLanguage !== "en" && kind !== "audio"
        ? `Visual Scene: ${userText}`
        : `Scene: ${userText}`,
    );
  } else if (kind !== "llm") {
    prioritizedBlocks.push("Render faithfully from canonical specs below.");
  }
  if (modelSkill?.prefixDirective && (!targetSlot || input.contactShotLead)) {
    prioritizedBlocks.push(modelSkill.prefixDirective);
  }

  // PRIORITY 2: Continuity Anchor & Prior Causal Beats (prevents Scene 1 -> Scene 2 teleportation!)
  if (continuityText) {
    prioritizedBlocks.push(`Continuity: ${continuityText}`);
  } else if (context.previousBeats.length > 0) {
    prioritizedBlocks.push(`Prior: ${context.previousBeats.slice(-2).join(" | ")}`);
  }

  // Give every linked subject a share of the prompt before adding optional craft cues.
  const multiCharacter = context.characters.length > 1;
  prioritizedBlocks.push(
    ...context.characters.map((ch) => formatCharacterBlock(ch, { targetSlot, kind, multiCharacter })),
  );
  prioritizedBlocks.push(...context.locations.map(formatLocationBlock));
  if (context.props.length) {
    prioritizedBlocks.push(`Props: ${context.props.map((p) => `${p.title} (${sanitizeText(p.description, 120)})`).join("; ")}.`);
  }

  // PRIORITY 5: Universe Visual Bible & Style
  const styleBlockParts: string[] = [];
  if (context.universeName || context.universeGenre) {
    styleBlockParts.push(
      `Universe: ${context.universeName}${context.universeGenre ? ` (${context.universeGenre})` : ""}`,
    );
  }
  if (context.visualStyleDirective) {
    styleBlockParts.push(sanitizeText(context.visualStyleDirective, 320));
  }
  if (context.style) {
    styleBlockParts.push(
      [
        `Visual Style (${context.style.title}): ${sanitizeText(context.style.description, 220)}`,
        readStringField(context.style.details, "medium") && `medium: ${readStringField(context.style.details, "medium")}`,
        readStringField(context.style.details, "palette") && `palette: ${readStringField(context.style.details, "palette")}`,
        readStringField(context.style.details, "camera") && `camera grammar: ${readStringField(context.style.details, "camera")}`,
        readStringField(context.style.details, "mood") && `mood: ${readStringField(context.style.details, "mood")}`,
        readStringField(context.style.details, "lighting") && `lighting: ${readStringField(context.style.details, "lighting")}`,
      ].filter(Boolean).join(". "),
    );
  }
  if (styleBlockParts.length > 0) {
    prioritizedBlocks.push(styleBlockParts.join(". "));
  }


  if (context.storySummary?.style && kind !== "audio") prioritizedBlocks.push(`Story style: ${sanitizeText(context.storySummary.style, 160)}`);
  const essentialCount = prioritizedBlocks.length;
  if (kind !== "video" && kind !== "audio" && !targetSlot) {
    prioritizedBlocks.push(defaultVisualHarnessByFeature[feature] ?? defaultVisualHarnessByFeature.general);
  }

  // PRIORITY 6: World Lore & Story Script Excerpt (LLM / remaining budget)
  if (context.storySummary && kind === "llm") {
    prioritizedBlocks.push(
      `Story "${context.storySummary.title}" (${context.storySummary.language}): ${sanitizeText(context.storySummary.synopsis, 400)}${
        context.storySummary.narrativeExcerpt ? ` | Script excerpt: ${sanitizeText(context.storySummary.narrativeExcerpt, 400)}` : ""
      }`,
    );
  }
  if (context.worldLore.length > 0) {
    prioritizedBlocks.push(
      `World Lore: ${context.worldLore.map((w) => `[${w.kind}] ${w.title}: ${sanitizeText(w.description, 160)}`).join(" | ")}.`,
    );
  }

  // Compute negative constraints; when the model lacks native negative_prompt support,
  // reserve dedicated budget for a compact anti-drift Avoid footer so it is NEVER truncated by verbose lore.
  const videoAvoids = kind === "video" ? [
    "duplicate subjects", "sudden character appearance", "environment morphing", "prop disappearance",
    "face or costume drift", "frozen ending", "end-frame snap", "hand or object warping", "extreme camera rotation", "lighting shifts",
  ] : [];
  const avoidList = [
    ...new Set([
      ...videoAvoids,
      ...(modelSkill?.extraNegativeTokens ?? []),
      ...extractAvoidList(context, input.userNegativePrompt),
    ]),
  ];
  const negativePrompt = avoidList.join(", ").slice(0, 800);
  const inlineAvoidFooter =
    input.supportsNegativePrompt === false && kind !== "audio" && kind !== "llm"
      ? `Avoid: ${avoidList.slice(0, 8).join(", ")}.`.slice(0, 220)
      : "";
  const videoGuard = kind === "video" ? [
    input.hasSceneFrame ? "Animate the existing composition; each visible character remains a single person." : "Each named character appears once.",
    "New characters enter via a visible doorway or frame edge. Keep space, identity, outfit, props and lighting stable. Maintain hand-object contact and grounded steps. One motivated camera move; reach the end pose gradually.",
    input.audioDriven ? "Follow the supplied audio, preserving its speech and timing; sync only the intended speaker." : input.nativeAudio ? "Speak each specified line once, only its named speaker mouths it; no invented or repeated dialogue." : "Silent visual action; no invented speech or soundtrack. If lip sync is planned, leave mouth motion natural.",
  ].join(" ") : kind === "image" && feature === "shot" ? "Compose a single coherent shot. References are identity, wardrobe and environment anchors; depict each specified character once." : "";
  const videoDirection = kind === "video" ? sanitizeText(input.videoDirection ?? "", Math.max(0, maxLength - videoGuard.length - 100)) : "";
  const reservedAvoid = videoGuard ? inlineAvoidFooter.slice(0, Math.max(0, maxLength - videoGuard.length - videoDirection.length - 100)) : inlineAvoidFooter;
  const fixedBlocks = [videoGuard, videoDirection, reservedAvoid].filter(Boolean).join("\n\n").slice(0, Math.max(0, maxLength - 2));
  const bodyMaxLength = Math.max(0, maxLength - fixedBlocks.length - (fixedBlocks ? 2 : 0));

  const essential = prioritizedBlocks.slice(0, essentialCount);
  const separatorLength = Math.max(0, essential.length - 1) * 2;
  const available = Math.max(0, bodyMaxLength - separatorLength);
  const compact = (block: string, budget: number) => {
    if (block.length <= budget) return block;
    if (budget < 2) return block.slice(0, budget);
    const candidate = block.slice(0, budget - 1);
    const boundary = candidate.lastIndexOf(" ");
    return (boundary > budget * 0.7 ? candidate.slice(0, boundary) : candidate) + "…";
  };
  // Water-fill the budget so a long action or character description cannot eliminate later canon.
  let remaining = available;
  const allocations = essential.map(() => 0);
  const pending = new Set(essential.map((_, index) => index));
  while (pending.size && remaining > 0) {
    const share = Math.max(1, Math.floor(remaining / pending.size));
    for (const index of pending) {
      const amount = Math.min(share, essential[index].length - allocations[index], remaining);
      allocations[index] += amount;
      remaining -= amount;
      if (allocations[index] >= essential[index].length) pending.delete(index);
      if (!remaining) break;
    }
  }
  let compiled = essential.map((block, index) => compact(block, allocations[index])).filter(Boolean).join("\n\n");
  for (const block of prioritizedBlocks.slice(essentialCount)) {
    const budget = bodyMaxLength - compiled.length - (compiled ? 2 : 0);
    if (budget < 90) break;
    compiled += (compiled ? "\n\n" : "") + compact(block, budget);
  }
  if (fixedBlocks) {
    compiled = compiled ? `${fixedBlocks}\n\n${compiled}` : fixedBlocks;
  }

  const systemPrompt = [
    `You are Kisalora Continuity Director (${PROMPT_HARNESS_VERSION}).`,
    `Keep UI locale separate from creative language; respect story/project language: ${context.projectLanguage}.`,
    "Enforce strict continuity precedence: Primary Shot Action & Camera > Prior Scene/Shot Continuity Relay > Canonical Character Identity & Active Wardrobe > Spatial Location Routes > Visual Bible.",
    "Never invent teleporting scene jumps without a spatial or temporal transition bridge.",
  ].join(" ");

  return {
    compiledPrompt: compiled,
    negativePrompt,
    systemPrompt,
    sources: context.sources,
    harnessVersion: PROMPT_HARNESS_VERSION,
  };
}
