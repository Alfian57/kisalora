import type { ContextSourceRef } from "@/db/schema";
import type { ReferenceRoleBinding, VideoInputMode } from "@/modules/generation/contracts";
import type { ModelKind } from "@/modules/generation/model-registry";
import type { MultiAngleSegment, VideoAudioMode } from "@/modules/story/production";
import type { ActorPosture } from "@/modules/story/spatial-math";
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

export const PROMPT_HARNESS_VERSION = "kisalora-harness-v6";

export function estimatePromptTokens(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

/**
 * Expands abstract prop-manipulation verbs into explicit physical finger/surface choreography
 * so video models animate natural mechanical motion instead of teleporting or morphing objects.
 */
export function expandAbstractPropAction(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (/\b(?:opens?|opening|flips?\s+open|membuka)\s+(?:(?:the|his|her|their|a|an)\s+)?(?:[\w-]+\s+){0,2}(?:journal|book|diary|notebook|ledger|tome|buku|jurnal|catatan)\b/i.test(trimmed)) {
    return "Physical hand choreography: one hand steadies the spine while the other hand's fingertips visibly lift the front cover edge and turn it cleanly open along the hinge; preserve rigid page dimensions and finger contact, zero sudden morphing or teleporting.";
  }
  if (/\b(?:unfolds?|unfolding|opens?|opening|membentangkan|membuka)\s+(?:(?:the|his|her|their|a|an)\s+)?(?:[\w-]+\s+){0,2}(?:map|scroll|letter|parchment|blueprint|envelope|peta|surat|gulungan)\b/i.test(trimmed)) {
    return "Physical hand choreography: both hands grip opposite edges of the folded paper and pull creases smoothly flat with natural paper stiffness and finger tension; zero abrupt shape pop or hand fusion.";
  }
  if (/\b(?:opens?|opening|unlatches?|unbuckles?|pushes?\s+open|pulls?\s+open|membuka|mendorong)\s+(?:(?:the|his|her|their|a|an)\s+)?(?:[\w-]+\s+){0,2}(?:door|gate|chest|box|locket|pendant|satchel|clasp|pintu|gerbang|kotak|peti|tas)\b/i.test(trimmed)) {
    return "Physical hand choreography: fingers grip the latch/handle firmly first (contact), apply deliberate weight to swing/lift it along its physical hinge (draw), and follow through smoothly without hands phasing through solid material.";
  }
  if (/\b(?:puts?\s+on|wears?|slips?\s+on|hands?\s+over|passes?\s+to|picks?\s+up|mengenakan|memakai|menyerahkan|mengambil)\b/i.test(trimmed)) {
    return "Physical hand choreography: keep the object visibly gripped throughout the transfer arc with grounded wrist rotation and continuous palm contact; zero object disappearance or mid-air teleportation.";
  }
  return null;
}

const slotDirectives: Record<string, string> = {
  masterSheet:
    "3-Panel Headless-Body Character Reference Sheet on a clean neutral #808080 matte gray studio backdrop in a single 16:9 image: Panel 1 (left third) High-Resolution Face Close-Up portrait with natural skin pores, subtle human asymmetry, and 2 micro-expression callouts; Panel 2 (center third) Full-Body Front View cropped cleanly BELOW THE NECK (HEADLESS, no face/head shown) displaying exact outfit tailoring, posture, and silhouette; Panel 3 (right third) Full-Body Back View cropped cleanly BELOW THE NECK (HEADLESS, no head shown) displaying back outfit seams and silhouette; forces video models to pull facial detail strictly from Panel 1; even studio lighting, zero text labels or watermarks",
  masterSheetClassic:
    "All-in-one professional character design turnaround sheet in a single 16:9 image on a clean neutral studio backdrop: left/center showing aligned full-body Front, Back, Left Side Profile, and Three-Quarter views in neutral A-pose with identical proportions, hair, and outfit seams; right panel showing crisp Face Close-up plus 3 key facial expressions (calm, determined, surprised) and core wardrobe texture callouts; even studio lighting, no text labels or watermarks",
  accessoriesSheet:
    "Single consolidated character accessories and signature gear callout sheet on a clean neutral studio backdrop: arrange ALL listed items neatly separated in an organized 2x2 or 3x2 equal-cell flat-lay grid layout with clean borders between cells so individual items can be sliced independently without overlap, matching art style, material textures, metal/fabric finishes, and scale consistency; crisp studio lighting, no text labels or watermarks",
  faceOnly:
    "High-resolution neutral-backdrop close-up portrait of the character's head and face ONLY, cropped cleanly above the neckline/collar so zero clothing, jewelry, or spoiler chest accessories appear; authentic skin pores, natural human asymmetry, consistent eye/brow/hair silhouette, even soft studio lighting, zero text labels or watermarks",
  lookbookSheet:
    "Single 16:9 multi-panel character lookbook sheet on a clean neutral studio backdrop showing the exact same character in each requested alternate outfit/look arranged side-by-side in clean equal grid panels, preserving identical face, hair, and body proportions across every panel, no text labels or watermarks",
  propsSheet:
    "Single consolidated 16:9 studio prop reference sheet arranging ALL listed universe props neatly in equal grid panels on a neutral studio backdrop, crisp materials, silhouette clarity, consistent art style, no text labels or watermarks",
  locationMultiAngle:
    "Single 16:9 multi-angle environment concept sheet in a clean 2x2 4-view grid showing 4 spatially consistent perspectives of the exact same location: Top-Left Front 3/4 Wide Establishing view with dominant Spatial Anchor and Motivated Lighting; Top-Right 180-degree Reverse/Back view (showing what lies behind the front camera with zero duplicated front landmarks); Bottom-Left Left-Side Lateral view; Bottom-Right Right-Side Lateral view; unified weather, architectural geometry, and palette, no text labels or watermarks",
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
    const variantNegative = readStringField(ch.profile, "_negativeLockText");
    if (variantNegative) avoids.push(variantNegative);
    const excluded = Array.isArray(ch.profile._excludedAccessories)
      ? ch.profile._excludedAccessories.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      : [];
    for (const item of excluded) {
      avoids.push(`no ${sanitizeText(item, 80)}`);
    }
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
    "subtitles",
    "captions",
    "burned-in text",
    "lower-third graphics",
    "ticker text",
    "gibberish signage",
    "corrupted anatomy",
    "extra limbs",
    "blurry text artifacts",
  );
  return [...new Set(avoids.map((item) => item.trim()).filter(Boolean))];
}

/**
 * Computes relative height proportion directives when 2+ characters with `heightCm` share a shot
 * (prevents child-vs-adult scaling bugs and inconsistent multi-character height drift).
 */
export function computeRelativeHeightDirective(
  characters: ReadonlyArray<{ name: string; profile: Record<string, unknown> }>,
): string | null {
  const measured = characters
    .map((ch) => ({
      name: ch.name,
      heightCm: typeof ch.profile.heightCm === "number" && Number.isFinite(ch.profile.heightCm)
        ? Math.round(ch.profile.heightCm)
        : null,
      age: typeof ch.profile.age === "string" ? ch.profile.age.trim() : "",
    }))
    .filter((item): item is { name: string; heightCm: number; age: string } => item.heightCm !== null && item.heightCm >= 40);
  if (measured.length < 2) return null;
  const sorted = [...measured].sort((a, b) => b.heightCm - a.heightCm);
  const tallest = sorted[0]!;
  const comparisons = sorted.slice(1).map((other) => {
    const diff = tallest.heightCm - other.heightCm;
    const isChild = other.heightCm <= 145 || /\b(?:child|kid|boy|girl|toddler|anak)\b/i.test(other.age);
    const childNote = isChild ? " (authentic juvenile head-to-body proportions, NOT a shrunken adult)" : "";
    if (diff >= 35) return `${tallest.name} (${tallest.heightCm}cm) towers markedly over ${other.name} (${other.heightCm}cm)${childNote}`;
    if (diff >= 12) return `${tallest.name} (${tallest.heightCm}cm) stands clearly taller than ${other.name} (${other.heightCm}cm)${childNote}`;
    return `${tallest.name} (${tallest.heightCm}cm) and ${other.name} (${other.heightCm}cm) share nearly equal standing height`;
  });
  return `Relative character scale lock: ${comparisons.join("; ")}.`;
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
  options: { targetSlot?: string; kind: ModelKind; multiCharacter: boolean; startFrameAntiDuplicate?: boolean },
): string {
  const { targetSlot, kind, multiCharacter, startFrameAntiDuplicate } = options;
  const isVisual = kind === "image" || kind === "video";
  if (startFrameAntiDuplicate) {
    const emotion = readStringField(ch.profile, "activeEmotion");
    const condition = readStringField(ch.profile, "activeCondition");
    const negLock = readStringField(ch.profile, "_negativeLockText");
    return [
      `Existing subject "${ch.name}" (already depicted in start frame — animate this single person only; do NOT re-spawn, clone, or alter face/hair/outfit; starting spot stays empty once they move)`,
      emotion && `emotion: ${emotion}`,
      condition && `condition: ${condition}`,
      negLock && `strictly absent: ${negLock}`,
    ].filter(Boolean).join(". ");
  }

  const orderedSlots = [...ch.slots]
    .filter((s) => Boolean(s.notes?.trim()))
    .sort((a, b) => (a.slot === targetSlot ? -1 : b.slot === targetSlot ? 1 : 0));
  const slotNotesText = orderedSlots
    .slice(0, isVisual ? 2 : 4)
    .map((s) => `${s.slot}: ${sanitizeText(s.notes, 140)}`)
    .join("; ");
  const excludedSet = new Set(
    (Array.isArray(ch.profile._excludedAccessories) ? ch.profile._excludedAccessories : [])
      .filter((v): v is string => typeof v === "string")
      .map((v) => v.trim().toLowerCase()),
  );
  const rawAccessoryItems = Array.isArray(ch.profile.accessoryItems)
    ? ch.profile.accessoryItems.filter(
        (v): v is string =>
          typeof v === "string"
          && v.trim().length > 0
          && !excludedSet.has(v.trim().toLowerCase()),
      )
    : [];
  const rawAccessoriesText = readStringField(ch.profile, "accessories");
  const filteredAccessoriesText = excludedSet.size > 0 && rawAccessoriesText
    ? rawAccessoriesText
        .split(/[,;]+/)
        .map((part) => part.trim())
        .filter((part) => part && ![...excludedSet].some((ex) => part.toLowerCase().includes(ex)))
        .join(", ")
    : rawAccessoriesText;
  const combinedAccessories = [...rawAccessoryItems, filteredAccessoriesText].filter(Boolean).join(", ");
  const negativeLockText = readStringField(ch.profile, "_negativeLockText");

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
    negativeLockText && `MUST NOT WEAR/CARRY: ${negativeLockText}`,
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
 * Token-priority single-pass prompt compiler (v6):
 * - Mode-aware Start-Frame anti-duplication (strips physical appearance blocks in start_frame / start_end_frame video)
 * - Clean Diegetic Audio default (strict anti-music clause unless full_score requested)
 * - Auto hand-choreography expansion for abstract prop-opening verbs
 * - Spatial frustum (VISIBLE vs OFF-SCREEN) + anatomical left/right + posture/scale + multi-angle cut binding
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
  audioMode?: VideoAudioMode;
  audioDriven?: boolean;
  hasSceneFrame?: boolean;
  hasVideoReference?: boolean;
  videoInputMode?: VideoInputMode;
  referenceRoles?: ReferenceRoleBinding[];
  organicRealism?: boolean;
  blocking?: string;
  characterPosture?: ActorPosture;
  scaleAnchorNote?: string;
  spatialDirectives?: string;
  allowCameraLook?: boolean;
  culturalGrounding?: string;
  stylized2dLock?: boolean;
  cameraMovement?: string;
  motionTempo?: "realtime_snappy" | "natural" | "dramatic_slow";
  matchAnchor?: { kind: "action_overlap" | "graphic_shape" | "push_through"; description: string };
  multiAnglePlan?: MultiAngleSegment[];
  imageEngineColorProfile?: string;
  microBeats?: MicroBeatsInput;
  flashbackCue?: FlashbackCue;
  contactShotLead?: boolean;
  durationSeconds?: number;
  hasDialogueLines?: boolean;
}): CompiledPrompt {
  const { feature, kind, targetSlot, context } = input;
  const maxLength = Math.max(1, input.maxLength ?? 2_400);
  // Strip self-sabotaging "not slow motion" phrasing from positive prompt (diffusion models latch onto "slow motion")
  const rawUserText = sanitizeText(input.userPrompt ?? "", 4_000);
  const userText = kind === "video"
    ? rawUserText
        .replace(
          /\b(?:not\s+slow[- ]?mo(?:tion)?|no\s+slow[- ]?mo(?:tion)?|without\s+slow[- ]?mo(?:tion)?|avoid\s+slow[- ]?mo(?:tion)?|jangan\s+slow[- ]?mo(?:tion)?|bukan\s+gerak\s+lambat)\b/gi,
          "brisk real-time 24fps cadence",
        )
        .replace(/\b(?:no\s+zoom(?:ing)?|do\s+not\s+zoom|don't\s+zoom|jangan\s+zoom)\b/gi, "fixed prime focal length")
    : rawUserText;
  const continuityText = sanitizeText(input.continuityAnchor ?? context.continuityAnchor ?? "", 1_200);
  const primaryLoc = context.locations[0];
  const spatialAnchor = primaryLoc ? readStringField(primaryLoc.details, "spatialAnchor") : "";
  const motivatedLightSource = primaryLoc ? readStringField(primaryLoc.details, "motivatedLightSource") : "";

  const startFrameAntiDuplicate =
    kind === "video"
    && (
      input.videoInputMode === "start_frame"
      || input.videoInputMode === "start_end_frame"
      || (!input.videoInputMode && Boolean(input.hasSceneFrame))
    );

  const resolvedAudioMode: VideoAudioMode = input.audioMode
    ?? (input.nativeAudio
      ? (input.hasDialogueLines ? "diegetic_and_dialogue" : "diegetic_only")
      : "silent");

  const is2dStylized =
    input.stylized2dLock === true
    || /\b(?:anime|2d\s+animat|cel[- ]?shad|hand[- ]?drawn|ghibli|manga|webtoon|komik)\b/i.test(
      `${context.universeGenre} ${context.visualStyleDirective ?? ""}`,
    );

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
        // Never inject photorealistic skin-pore optics into 2D anime/cel-shaded universes!
        organicRealism: is2dStylized ? false : input.organicRealism,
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

  // Posture & Scale Anchor Lock (prevents kneeling->standing drift & height distortion)
  if (input.characterPosture || input.scaleAnchorNote?.trim()) {
    const postureParts = [
      input.characterPosture ? `posture: ${input.characterPosture}` : "",
      input.scaleAnchorNote?.trim() ? `scale anchor: ${sanitizeText(input.scaleAnchorNote, 200)}` : "",
    ].filter(Boolean);
    prioritizedBlocks.push(`Subject posture & scale lock: ${postureParts.join("; ")}.`);
  }

  // Spatial Frustum & Anatomical Left/Right Directives (VISIBLE vs MUST_BE_OFF_SCREEN)
  if (input.spatialDirectives?.trim()) {
    prioritizedBlocks.push(sanitizeText(input.spatialDirectives, 580));
  }

  // Multi-Character Attribute-Bleed Isolation + Relative Height Proportion Lock
  if (context.characters.length >= 2 && (kind === "image" || kind === "video")) {
    if (!input.spatialDirectives?.includes("Multi-character regional separation")) {
      prioritizedBlocks.push(
        "Multi-character isolation: keep each character's facial structure, hairstyle, clothing color, and accessories strictly confined to their own body; zero attribute bleed, zero outfit swapping, zero facial blending.",
      );
    }
    const heightDir = computeRelativeHeightDirective(context.characters);
    if (heightDir) prioritizedBlocks.push(heightDir);
  }

  // Anti-Fourth-Wall Camera Stare Lock (unless explicitly requested as POV / direct camera look)
  const promptWantsCameraLook = /\b(?:looks?\s+(?:straight\s+|directly\s+)?(?:at|into)\s+(?:the\s+)?camera|breaking\s+the\s+fourth\s+wall|eye\s+contact\s+with\s+(?:the\s+)?lens|pov\s+interview|menatap\s+(?:langsung\s+)?ke\s+kamera)\b/i.test(userText);
  if (
    !input.allowCameraLook
    && !promptWantsCameraLook
    && !targetSlot
    && (kind === "video" || (kind === "image" && feature === "shot"))
    && context.characters.length > 0
  ) {
    prioritizedBlocks.push(
      "Eyeline & gaze lock: characters keep natural in-scene eyelines toward scene partners or focal objects; NEVER abruptly turn to stare blankly into the camera lens.",
    );
  }

  // Locked-Tripod Anti-Zoom-Creep & Rectilinear Wide-Lens Geometry Lock
  const wantsStaticTripod =
    input.cameraMovement === "static"
    || /\b(?:static\s+(?:shot|camera|tripod)|locked[- ]?off|tripod\s+shot|kamera\s+diam|statis)\b/i.test(userText);
  if (wantsStaticTripod && kind === "video") {
    prioritizedBlocks.push(
      "Locked cinema tripod mount: fixed prime focal length, immovable edge landmarks, zero push-in zoom creep, zero unintended pan or horizon drift; rectilinear distortion-free geometry.",
    );
  }

  // Motion Tempo & Alive Acting / Non-Mannequin micro-cues (prevents floaty slow-mo & dead eyes)
  if (kind === "video") {
    if (input.motionTempo === "realtime_snappy") {
      prioritizedBlocks.push(
        "Motion tempo: crisp real-time 24fps brisk cadence, snappy decisive movement, grounded gravity weight, natural cloth/wind speed.",
      );
    } else if (input.motionTempo === "dramatic_slow") {
      prioritizedBlocks.push(
        "Motion tempo: intentional smooth high-frame-rate dramatic cadence with steady momentum and zero stutter.",
      );
    } else if (input.motionTempo === "natural") {
      prioritizedBlocks.push(
        "Motion tempo: natural real-time human pacing with grounded physical inertia.",
      );
    }
    if (input.matchAnchor?.description?.trim()) {
      const desc = sanitizeText(input.matchAnchor.description, 220);
      if (input.matchAnchor.kind === "action_overlap") {
        prioritizedBlocks.push(`Match-on-Action overlap: continue the exact physical motion trajectory mid-beat (${desc}) preserving screen direction and velocity across the cut.`);
      } else if (input.matchAnchor.kind === "graphic_shape") {
        prioritizedBlocks.push(`Hard graphic match cut anchored on shared geometric silhouette (${desc}) with clean crisp transition and zero waxy morphing.`);
      } else {
        prioritizedBlocks.push(`Push-through camera reveal (${desc}) using natural foreground occlusion and motion blur rather than artificial cross-dissolve.`);
      }
    }
    if (context.characters.length > 0 && input.organicRealism !== false && !is2dStylized) {
      prioritizedBlocks.push(
        "Natural living acting: subtle human eye saccades, organic blink cadence, alive breathing posture, authentic eye-and-mouth micro-expression sync; any background figures stay subtly alive in soft shallow depth of field.",
      );
    }
  }

  // 2D Anime / Hand-Drawn Cel-Shading Lock (prevents mid-clip 2D -> 3D CGI plastic morphing & line boiling)
  if (is2dStylized && (kind === "image" || kind === "video")) {
    prioritizedBlocks.push(
      kind === "video"
        ? "Strict 2D hand-drawn cel-shaded animation lock: uniform crisp clean ink lineweight, flat matte cel shadow blocks, stepped 12fps anime motion cadence, zero 3D CGI render, zero photorealistic skin pores, zero erratic line boiling."
        : "Strict 2D hand-drawn cel-shaded illustration lock: crisp clean ink linework, flat matte cel shading, zero 3D CGI plastic render.",
    );
  }

  // Night / Low-Light Exposure Lock (prevents webcam auto-exposure pumping, muddy darks & erratic fire/neon hue shifts)
  const locLightingRaw = primaryLoc ? `${readStringField(primaryLoc.details, "time")} ${readStringField(primaryLoc.details, "lighting")}` : "";
  const isLowLightScene = /\b(?:night|midnight|moonlit|candle|firelight|campfire|lantern|neon|dark\s+alley|nocturnal|low[- ]?light|malam|lentera|api\s+unggun)\b/i.test(
    `${userText} ${locLightingRaw}`,
  );
  if (isLowLightScene && kind === "video") {
    prioritizedBlocks.push(
      "Low-light exposure lock: steady manual cinema sensor exposure (zero auto-exposure pumping), clean shadow detail via subtle motivated rim/ambient fill (no muddy crushed darks), spatially fixed firelight/neon hue temperature.",
    );
  }

  // Auto Hand-Choreography Expansion when abstract prop-opening verbs appear without manual microBeats
  const hasManualMicroBeats = Boolean(
    input.microBeats?.contact?.trim() || input.microBeats?.draw?.trim() || input.microBeats?.release?.trim(),
  );
  if (kind === "video" && !hasManualMicroBeats) {
    const autoHand = expandAbstractPropAction(userText);
    if (autoHand) prioritizedBlocks.push(autoHand);
  }

  // Multi-Angle Sequence Plan with hard cut boundary & anchor binding
  if (kind === "video" && input.multiAnglePlan && input.multiAnglePlan.length > 0) {
    const segText = input.multiAnglePlan
      .slice()
      .sort((a, b) => a.index - b.index)
      .map((seg, idx) => {
        const angleTag = seg.cameraAngle ? ` [${seg.cameraAngle.replace(/_/g, " ")}]` : "";
        const anchorNote = seg.startAnchorAssetId || seg.endAnchorAssetId
          ? " (anchor-locked cut boundary, hard instantaneous cut, zero morph dissolve)"
          : "";
        return `Cut ${idx + 1} [${seg.startSec}s-${seg.endSec}s]${angleTag}: ${sanitizeText(seg.action, 180)}${anchorNote}`;
      })
      .join(" -> ");
    prioritizedBlocks.push(`Multi-angle sequence plan: ${segText}.`);
  }

  // Positional Reference Role Mapping (for multi-ref / ingredient-to-video models)
  if (input.referenceRoles && input.referenceRoles.length > 0 && (kind === "video" || kind === "image")) {
    const mapText = input.referenceRoles
      .slice(0, 8)
      .map((binding, idx) => {
        const label = binding.label ? ` (${sanitizeText(binding.label, 48)})` : "";
        const time = typeof binding.cutTimeSec === "number" ? ` @ ${binding.cutTimeSec}s` : "";
        return `Image ${idx + 1} = ${binding.role}${label}${time}`;
      })
      .join("; ");
    prioritizedBlocks.push(`Reference role map: ${mapText}.`);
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
  // In start_frame / start_end_frame video mode, emit anti-duplication compact tags instead of re-describing wardrobe/face!
  const multiCharacter = context.characters.length > 1;
  prioritizedBlocks.push(
    ...context.characters.map((ch) =>
      formatCharacterBlock(ch, { targetSlot, kind, multiCharacter, startFrameAntiDuplicate }),
    ),
  );
  if (!startFrameAntiDuplicate) {
    prioritizedBlocks.push(...context.locations.map(formatLocationBlock));
  } else if (primaryLoc) {
    const locLighting = readStringField(primaryLoc.details, "lighting");
    prioritizedBlocks.push(
      `Environment lock "${primaryLoc.name}": preserve exact start-frame set geometry and lighting${locLighting ? ` (${locLighting})` : ""}; zero background drift.`,
    );
  }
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
  if (input.culturalGrounding?.trim() && (kind === "image" || kind === "video")) {
    styleBlockParts.push(`Cultural & regional visual grounding: ${sanitizeText(input.culturalGrounding, 260)}`);
  }
  if (context.visualStyleDirective) {
    styleBlockParts.push(sanitizeText(context.visualStyleDirective, 320));
  }
  if (input.imageEngineColorProfile?.trim() && kind === "image") {
    styleBlockParts.push(`Color & grain lock: ${sanitizeText(input.imageEngineColorProfile, 220)}`);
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
  const antiMusicAvoids =
    kind === "video" && input.nativeAudio && resolvedAudioMode !== "full_score"
      ? ["background music", "musical score", "soundtrack", "orchestral swell"]
      : [];
  const stylized2dAvoids = is2dStylized
    ? ["3d cgi render", "photorealistic skin pores", "volumetric 3d shading", "erratic boiling linework", "muddy airbrush gradients"]
    : [];
  const tempoAvoids =
    kind === "video" && (input.motionTempo === "realtime_snappy" || input.motionTempo === "natural")
      ? ["slow motion", "floaty underwater physics"]
      : [];
  const tripodAvoids =
    kind === "video" && wantsStaticTripod
      ? ["accidental slow zoom", "camera creep", "ken burns push-in"]
      : [];
  const videoAvoids = kind === "video" ? [
    "duplicate subjects", "ghost clone left behind", "sudden character appearance", "environment morphing",
    "prop disappearance", "face or costume drift", "frozen ending", "end-frame snap",
    "hand or object warping", "extreme camera rotation", "lighting shifts",
    "dead eyes", "vacant blank stare", "frozen mannequin extras", "rubbery facial warping",
    ...tempoAvoids,
    ...tripodAvoids,
    ...antiMusicAvoids,
  ] : [];
  const avoidList = [
    ...new Set([
      ...videoAvoids,
      ...stylized2dAvoids,
      ...(modelSkill?.extraNegativeTokens ?? []),
      ...extractAvoidList(context, input.userNegativePrompt),
    ]),
  ];
  const negativePrompt = avoidList.join(", ").slice(0, 800);
  // IMPORTANT: On models without a separate negative_prompt parameter, NEVER repeat trigger nouns
  // like "subtitles", "slow motion", or "zoom" in positive text (diffusion models fixate on those nouns!).
  const safeInlineAvoids = avoidList.filter(
    (token) => !/\b(?:subtitles?|captions?|ticker|lower-third|burned-in text|slow motion|zoom|push-in)\b/i.test(token),
  );
  const inlineAvoidFooter =
    input.supportsNegativePrompt === false && kind !== "audio" && kind !== "llm"
      ? `Clean frameless cinema plate free of on-screen typography or graphic overlays. Avoid: ${safeInlineAvoids.slice(0, 6).join(", ")}.`.slice(0, 240)
      : "";

  const audioGuardText = input.audioDriven
    ? "Follow the supplied audio, preserving its speech and timing; sync only the intended speaker."
    : !input.nativeAudio || resolvedAudioMode === "silent"
      ? "Silent visual action; no invented speech or soundtrack. If lip sync is planned, leave mouth motion natural."
      : resolvedAudioMode === "diegetic_only"
        ? "Audio: pure diegetic foley and ambient real-world sound only; completely silent of any background music, musical score, or soundtrack; no invented speech."
        : resolvedAudioMode === "diegetic_and_dialogue"
          ? "Audio: natural diegetic foley plus speak each specified line once, only its named speaker mouths it; completely silent of any background music, musical score, or soundtrack."
          : "Speak each specified line once, only its named speaker mouths it; no invented or repeated dialogue.";

  const videoGuard = kind === "video" ? [
    startFrameAntiDuplicate
      ? "Animate the existing composition; each visible character remains a single person and their starting spot stays empty as they move."
      : "Each named character appears once.",
    "New characters enter via a visible doorway or frame edge. Keep space, identity, outfit, props and lighting stable. Maintain hand-object contact and grounded steps. One motivated camera move; reach the end pose gradually.",
    audioGuardText,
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
