import type { ContextSourceRef } from "@/db/schema";
import type { ModelKind } from "@/modules/generation/model-registry";
import type { UniverseRagContext } from "./rag";

export type PromptFeature =
  | "general"
  | "character"
  | "world"
  | "place"
  | "scene"
  | "shot"
  | "editor";

export type CompiledPrompt = {
  compiledPrompt: string;
  negativePrompt: string;
  systemPrompt: string;
  sources: ContextSourceRef[];
  harnessVersion: string;
};

export const PROMPT_HARNESS_VERSION = "kisalora-harness-v3";

const slotDirectives: Record<string, string> = {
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

function formatCharacterBlock(ch: UniverseRagContext["characters"][number], targetSlot?: string): string {
  const orderedSlots = [...ch.slots]
    .filter((s) => Boolean(s.notes?.trim()))
    .sort((a, b) => (a.slot === targetSlot ? -1 : b.slot === targetSlot ? 1 : 0));
  const slotNotesText = orderedSlots
    .slice(0, 4)
    .map((s) => `${s.slot}: ${sanitizeText(s.notes, 180)}`)
    .join("; ");
  const parts = [
    `Subject "${ch.name}"`,
    sanitizeText(ch.identity, 260),
    sanitizeText(ch.appearance, 220),
    readStringField(ch.profile, "age") && `age: ${readStringField(ch.profile, "age")}`,
    readStringField(ch.profile, "species") && `species: ${readStringField(ch.profile, "species")}`,
    readStringField(ch.profile, "build") && `build: ${readStringField(ch.profile, "build")}`,
    readStringField(ch.profile, "face") && `face: ${readStringField(ch.profile, "face")}`,
    readStringField(ch.profile, "hair") && `hair: ${readStringField(ch.profile, "hair")}`,
    readStringField(ch.profile, "marks") && `marks: ${readStringField(ch.profile, "marks")}`,
    readStringField(ch.profile, "outfit") && `outfit: ${readStringField(ch.profile, "outfit")}`,
    readStringField(ch.profile, "accessories") && `accessories: ${readStringField(ch.profile, "accessories")}`,
    readStringField(ch.profile, "activeEmotion") && `emotion: ${readStringField(ch.profile, "activeEmotion")}`,
    readStringField(ch.profile, "activeCondition") && `condition: ${readStringField(ch.profile, "activeCondition")}`,
    readStringField(ch.persona, "archetype") && `archetype: ${readStringField(ch.persona, "archetype")}`,
    slotNotesText ? `reference notes: ${slotNotesText}` : "",
    ch.relationships.length > 0 ? `relations: ${ch.relationships.slice(0, 3).join("; ")}` : "",
  ].filter(Boolean);
  return parts.join(". ");
}

function formatLocationBlock(loc: UniverseRagContext["locations"][number]): string {
  const parts = [
    `Location "${loc.name}"`,
    sanitizeText(loc.description, 260),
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
 * Token-priority single-pass prompt compiler (v3):
 * Orders blocks strictly from highest visual impact to background context so
 * length-capped models (2000-2500 chars) NEVER truncate core shot action or continuity anchors.
 */
export function compilePromptWithHarness(input: {
  feature: PromptFeature;
  kind: ModelKind;
  userPrompt?: string;
  userNegativePrompt?: string;
  continuityAnchor?: string;
  targetSlot?: string;
  context: UniverseRagContext;
  maxLength?: number;
  supportsNegativePrompt?: boolean;
  enhanceVisualPromptEn?: boolean;
}): CompiledPrompt {
  const { feature, kind, targetSlot, context } = input;
  const maxLength = Math.max(400, input.maxLength ?? 2_400);
  const userText = sanitizeText(input.userPrompt ?? "", 4_000);
  const continuityText = sanitizeText(input.continuityAnchor ?? context.continuityAnchor ?? "", 1_200);

  const prioritizedBlocks: string[] = [];

  // PRIORITY 1: Core Shot / Action / Camera Direction (NEVER placed at end!)
  if (targetSlot && slotDirectives[targetSlot]) {
    prioritizedBlocks.push(`Character Reference Turnaround (${targetSlot}): ${slotDirectives[targetSlot]}.`);
  }
  if (userText) {
    prioritizedBlocks.push(
      input.enhanceVisualPromptEn && context.projectLanguage !== "en" && kind !== "audio"
        ? `Primary Visual Direction (render faithful visual scene): ${userText}`
        : `Primary Direction: ${userText}`,
    );
  } else if (kind !== "llm") {
    prioritizedBlocks.push(
      "Primary Direction: Render faithfully from the canonical character, location, and style specifications below.",
    );
  }

  // PRIORITY 2: Continuity Anchor & Prior Causal Beats (prevents Scene 1 -> Scene 2 teleportation!)
  if (continuityText) {
    prioritizedBlocks.push(`Continuity Relay: ${continuityText}`);
  } else if (context.previousBeats.length > 0) {
    prioritizedBlocks.push(`Immediate Prior Context: ${context.previousBeats.slice(-2).join(" | ")}`);
  }

  // Give every linked subject a share of the prompt before adding optional craft cues.
  prioritizedBlocks.push(...context.characters.map((ch) => formatCharacterBlock(ch, targetSlot)));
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

  const essentialCount = prioritizedBlocks.length;
  if (kind === "video") {
    prioritizedBlocks.push("Preserve identity, wardrobe, held props and lighting. Use motivated camera movement and physically coherent motion.");
  } else if (kind !== "audio" && !targetSlot) {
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
  const avoidList = extractAvoidList(context, input.userNegativePrompt);
  const negativePrompt = avoidList.join(", ").slice(0, 800);
  const inlineAvoidFooter =
    input.supportsNegativePrompt === false && kind !== "audio" && kind !== "llm"
      ? `Avoid: ${avoidList.slice(0, 8).join(", ")}.`.slice(0, 220)
      : "";
  const bodyMaxLength = inlineAvoidFooter
    ? Math.max(120, maxLength - inlineAvoidFooter.length - 2)
    : maxLength;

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
  if (inlineAvoidFooter) {
    compiled = compiled ? `${compiled}\n\n${inlineAvoidFooter}` : inlineAvoidFooter;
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
