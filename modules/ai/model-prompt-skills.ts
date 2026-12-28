import { getModelRegistryEntry, type ModelKind } from "@/modules/generation/model-registry";
import { generateLlmCompletion, getLlmProviderMode } from "@/modules/generation/providers/llm";

export type ModelPromptFamily =
  | "seedance"
  | "veo"
  | "gemini_image"
  | "seedream"
  | "gpt_image"
  | "generic";

export type MicroBeatsInput = {
  contact?: string;
  draw?: string;
  release?: string;
};

export type FlashbackCue = "none" | "background_strip" | "charcoal_shift" | "monochrome_memory";

export function resolveModelPromptFamily(modelCode?: string): ModelPromptFamily {
  if (!modelCode) return "generic";
  const reg = getModelRegistryEntry(modelCode);
  const providerId = (reg?.capabilities.providerModelId ?? modelCode).toLowerCase();
  if (providerId.includes("seedance")) return "seedance";
  if (providerId.includes("veo")) return "veo";
  if (providerId.includes("seedream")) return "seedream";
  if (providerId.includes("gpt-image")) return "gpt_image";
  if (providerId.includes("gemini") && (reg?.kind === "image" || providerId.includes("image"))) {
    return "gemini_image";
  }
  return "generic";
}

export const ORGANIC_REALISM_DIRECTIVE =
  "Natural optical photography feel: subtle facial asymmetry, authentic skin pores and fine texture, lived-in cloth creases, motivated key-light direction with natural falloff, shallow cinema depth of field.";

export const ANTI_SLOP_NEGATIVE_TOKENS = [
  "plastic skin",
  "wax doll face",
  "uncanny overly symmetrical face",
  "flat unmotivated fill lighting",
  "oversharpened edges",
  "texture mush",
  "cgi video game render",
  "no depth of field",
] as const;

export function buildFlashbackCueDirective(cue?: FlashbackCue): string {
  switch (cue) {
    case "background_strip":
      return "Flashback visual cue: strip busy background clutter into a minimalist soft-focus atmospheric void so emotional focus locks strictly on the character.";
    case "charcoal_shift":
      return "Flashback visual cue: transition mid-scene from clean crisp linework into expressive hand-drawn charcoal strokes with muted desaturated memory contrast.";
    case "monochrome_memory":
      return "Flashback visual cue: cool desaturated monochrome film memory palette with gentle halation and soft peripheral vignette.";
    default:
      return "";
  }
}

export function buildBlockingAndMicroBeatsDirective(input: {
  blocking?: string;
  spatialAnchor?: string;
  motivatedLightSource?: string;
  microBeats?: MicroBeatsInput;
  contactShotLead?: boolean;
  flashbackCue?: FlashbackCue;
  durationSeconds?: number;
}): string {
  const parts: string[] = [];
  if (input.contactShotLead) {
    const endSec = Math.max(4, input.durationSeconds ?? 5);
    const anchor = input.spatialAnchor?.trim() || "primary set landmark";
    parts.push(
      `[0s-2s] Wide establishing contact shot locking every character and prop spatially relative to ${anchor}; [2s-${endSec}s] smooth motivated cut into main shot action keeping exact room geometry.`,
    );
  }
  if (input.blocking?.trim()) {
    const anchor = input.spatialAnchor?.trim();
    parts.push(
      anchor
        ? `Spatial blocking (anchor: ${anchor}): ${input.blocking.trim()}.`
        : `Spatial blocking: ${input.blocking.trim()}.`,
    );
  }
  if (input.motivatedLightSource?.trim()) {
    parts.push(`Motivated lighting: ${input.motivatedLightSource.trim()} (consistent shadow direction, no flat fill).`);
  }
  const mb = input.microBeats;
  if (mb && (mb.contact?.trim() || mb.draw?.trim() || mb.release?.trim())) {
    const steps = [
      mb.contact?.trim() ? `Contact: ${mb.contact.trim()}` : "",
      mb.draw?.trim() ? `Draw/Anticipation: ${mb.draw.trim()}` : "",
      mb.release?.trim() ? `Release/Follow-through: ${mb.release.trim()}` : "",
    ].filter(Boolean);
    if (steps.length) parts.push(`Micro-action choreography — ${steps.join(" -> ")}.`);
  }
  const fb = buildFlashbackCueDirective(input.flashbackCue);
  if (fb) parts.push(fb);
  return parts.join(" ");
}

/**
 * Modular model-specific prompt skill layer: adapts camera, temporal rhythm, reference cues,
 * and texture guidance to each video/image model family's proven prompting grammar.
 */
export function applyModelPromptSkill(input: {
  modelCode?: string;
  kind: ModelKind;
  blocking?: string;
  spatialAnchor?: string;
  motivatedLightSource?: string;
  microBeats?: MicroBeatsInput;
  flashbackCue?: FlashbackCue;
  contactShotLead?: boolean;
  organicRealism?: boolean;
  durationSeconds?: number;
  hasVideoReference?: boolean;
}): {
  family: ModelPromptFamily;
  prefixDirective: string;
  extraNegativeTokens: string[];
} {
  const family = resolveModelPromptFamily(input.modelCode);
  const parts: string[] = [];

  const blockingBlock = buildBlockingAndMicroBeatsDirective({
    blocking: input.blocking,
    spatialAnchor: input.spatialAnchor,
    motivatedLightSource: input.motivatedLightSource,
    microBeats: input.microBeats,
    contactShotLead: input.contactShotLead,
    flashbackCue: input.flashbackCue,
    durationSeconds: input.durationSeconds,
  });
  if (blockingBlock) parts.push(blockingBlock);

  if (family === "seedance") {
    parts.push(
      input.hasVideoReference
        ? "Seedance Motion Skill: lock facial likeness, voice cadence, and physical staging strictly to the supplied video/image references; grounded body weight, subtle natural handheld camera micro-breathing (no synthetic CGI glide)."
        : "Seedance Motion Skill: continuous grounded physics with tactile weight and momentum, subtle organic handheld camera feel (avoid weightless CGI gliding), crisp hand-object contact.",
    );
  } else if (family === "veo") {
    parts.push(
      "Veo Cinema Skill: 35mm theatrical lens optics with natural shallow depth of field, motivated practical light and consistent shadow angle, deliberate cinematic camera move, cohesive ambient soundscape when audio is enabled.",
    );
  } else if (family === "seedream") {
    parts.push(
      "Seedream 2K Craft Skill: crisp architectural and costume geometry, authentic material micro-texture, balanced dynamic range with natural film grain.",
    );
  } else if (family === "gpt_image") {
    parts.push(
      "GPT-Image Precision Skill: obey exact spatial placement, panel alignment, and clean edge fidelity without hallucinated extra objects or text labels.",
    );
  } else if (family === "gemini_image") {
    parts.push(
      "Gemini Visual Skill: cohesive lighting and identity fidelity anchored to supplied references, natural optics and clean composition.",
    );
  }

  const realism = input.organicRealism !== false && (input.kind === "image" || input.kind === "video");
  if (realism) {
    parts.push(ORGANIC_REALISM_DIRECTIVE);
  }

  return {
    family,
    prefixDirective: parts.join(" "),
    extraNegativeTokens: realism ? [...ANTI_SLOP_NEGATIVE_TOKENS] : [],
  };
}

export async function expandPromptWithModelSkill(input: {
  modelCode: string;
  kind: "image" | "video";
  brief: string;
  locale?: "en" | "id";
  spatialAnchor?: string;
  motivatedLightSource?: string;
  blocking?: string;
  contactShotLead?: boolean;
  flashbackCue?: FlashbackCue;
  microBeats?: MicroBeatsInput;
}): Promise<{
  expandedPrompt: string;
  family: ModelPromptFamily;
  mode: "mock" | "openrouter" | "direct";
}> {
  const family = resolveModelPromptFamily(input.modelCode);
  const reg = getModelRegistryEntry(input.modelCode);
  const maxChars = Math.min(2200, reg?.capabilities.maxInputChars ?? 2000);
  const skill = applyModelPromptSkill({
    modelCode: input.modelCode,
    kind: input.kind,
    blocking: input.blocking,
    spatialAnchor: input.spatialAnchor,
    motivatedLightSource: input.motivatedLightSource,
    microBeats: input.microBeats,
    flashbackCue: input.flashbackCue,
    contactShotLead: input.contactShotLead,
    organicRealism: true,
  });

  const providerMode = getLlmProviderMode();
  if (providerMode === "mock") {
    const deterministic = [
      input.brief.trim(),
      skill.prefixDirective,
    ]
      .filter(Boolean)
      .join(" ")
      .slice(0, maxChars);
    return { expandedPrompt: deterministic, family, mode: "mock" };
  }

  const systemInstruction = [
    `You are Kisalora's Model-Specific Cinematography Prompt Expander targeting family "${family}" (${input.modelCode}, ${input.kind}).`,
    `Expand the user's concise creative brief into ONE single production-ready English prompt under ${maxChars} characters.`,
    family === "seedance"
      ? "Emphasize clear second-by-second physical choreography (Contact -> Draw -> Release), spatial blocking relative to the set anchor, grounded weight, and organic handheld camera grit."
      : family === "veo"
        ? "Emphasize 35mm lens optics, motivated practical light sources, shadow direction, shallow depth of field, and smooth theatrical camera staging."
        : "Emphasize crisp visual composition, motivated lighting, authentic organic skin/fabric texture (avoiding CGI/plastic looks), and exact reference adherence.",
    "Return ONLY the expanded prompt text with no markdown fences, quotes, or commentary.",
  ].join(" ");

  const userPayload = [
    `Brief: ${input.brief.trim()}`,
    input.spatialAnchor ? `Spatial Anchor: ${input.spatialAnchor}` : "",
    input.motivatedLightSource ? `Motivated Light: ${input.motivatedLightSource}` : "",
    input.blocking ? `Blocking: ${input.blocking}` : "",
    input.contactShotLead ? "Include 2-second wide establishing contact shot opener before cutting to action." : "",
    input.flashbackCue && input.flashbackCue !== "none" ? `Flashback Cue: ${input.flashbackCue}` : "",
    input.microBeats
      ? `Micro-beats: ${JSON.stringify(input.microBeats)}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  const fallbackExpanded = `${input.brief.trim()} ${skill.prefixDirective}`.slice(0, maxChars);
  const completion = await generateLlmCompletion(
    {
      modelCode: "llm-deepseek-v3",
      provider: "openrouter",
      endpoint: "deepseek/deepseek-chat-v3-0324",
      messages: [
        { role: "system", content: systemInstruction },
        { role: "user", content: userPayload },
      ],
      temperature: 0.4,
      maxOutputTokens: 650,
    },
    () => fallbackExpanded,
  );

  const cleaned = completion.text.replace(/^["'`]+|["'`]+$/g, "").trim().slice(0, maxChars);
  return {
    expandedPrompt: cleaned || fallbackExpanded,
    family,
    mode: providerMode,
  };
}
