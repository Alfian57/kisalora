import { and, count, eq, gte, inArray } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { aiProviderSpendLedger, generationQuotes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import {
  calculateLlmActualMicroUsd,
  commitProviderSpendById,
  llmBudgetQuote,
  releaseProviderSpendById,
  reserveProviderSpend,
} from "@/modules/generation/budget";
import {
  getModelRegistryEntry,
  isLlmSupportedProvider,
  type LlmSupportedProvider,
  type ModelKind,
} from "@/modules/generation/model-registry";
import { moderateContent, ModerationError } from "@/modules/generation/moderation";
import {
  DEFAULT_PROMPT_EXPANDER_LLM_PRIORITY,
  resolveAvailableModel,
} from "@/modules/generation/provider-availability";
import { getEffectiveProviderConfig } from "@/modules/generation/providers/config-store";
import { generateLlmCompletion, getLlmProviderMode, type LlmProviderMode } from "@/modules/generation/providers/llm";
import { resolveCurrentMonthlyWindow } from "@/modules/plans/catalog";
import { readEffectivePlan } from "@/modules/plans/entitlements";

export type ModelPromptFamily =
  | "z_image"
  | "wan_image"
  | "qwen_image"
  | "nano_banana"
  | "happywan"
  | "wan_video"
  | "veo"
  | "gemini_omni"
  | "nexavids"
  | "nexabot_omni"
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
  const providerId = (reg?.capabilities.providerModelId ?? reg?.endpoint ?? modelCode).toLowerCase();
  if (providerId.includes("happywan")) return "happywan";
  if (providerId.includes("nexavids") || modelCode.includes("nexabot-muse2")) return "nexavids";
  if (providerId.includes("omni_flash") || modelCode.includes("nexabot-omni")) return "nexabot_omni";
  if (providerId.includes("veo")) return "veo";
  if (providerId.includes("gemini-omni")) return "gemini_omni";
  if (providerId.includes("wan2.7-i2v") || providerId.includes("wan2.7-t2v")) return "wan_video";
  if (providerId.includes("z-image")) return "z_image";
  if (providerId.includes("qwen-image")) return "qwen_image";
  if (providerId.includes("wan2.7-image")) return "wan_image";
  if (providerId.includes("nano-banana") || (providerId.includes("gemini") && reg?.kind === "image")) {
    return "nano_banana";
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

  if (family === "happywan") {
    parts.push(
      input.hasVideoReference
        ? "HappyWan Multi-Ref Motion Skill: lock facial likeness, costume silhouette, and physical staging strictly to the supplied reference video/image clips; grounded body weight and organic camera micro-breathing."
        : "HappyWan Cinema Skill: continuous grounded physics with tactile weight and momentum, expressive multi-reference identity lock, crisp hand-object contact.",
    );
  } else if (family === "wan_video") {
    parts.push(
      "Wan 2.7 Video Skill: smooth physical continuity from start frame to end frame, expressive natural motion rhythm, coherent lighting and synchronized dialogue/audio energy.",
    );
  } else if (family === "veo") {
    parts.push(
      "Veo 3.1 Cinema Skill: 35mm theatrical lens optics with natural shallow depth of field, motivated practical light and consistent shadow angle, deliberate cinematic camera move, cohesive ambient soundscape when audio is enabled.",
    );
  } else if (family === "gemini_omni") {
    parts.push(
      "Gemini Omni Video Skill: unified visual-and-audio cinematography with natural lip/dialogue synchronization, expressive blocking, and consistent lighting from references.",
    );
  } else if (family === "nexavids") {
    parts.push(
      "NexaVids 2.0 (Muse 2) Cinema Skill: cohesive multi-second visual storytelling with locked character & wardrobe fidelity from supplied references, natural physical motion, motivated practical lighting, and synchronized diegetic audio.",
    );
  } else if (family === "nexabot_omni") {
    parts.push(
      "Omni Flash 1.2 Skill: clean continuous single-shot cinematography with steady camera trajectory, crisp focal subject preservation, and natural ambient motion.",
    );
  } else if (family === "z_image") {
    parts.push(
      "Z-Image Turbo Skill: crisp rapid concept framing, clear focal silhouette, balanced exposure and direct visual storytelling without clutter.",
    );
  } else if (family === "wan_image") {
    parts.push(
      "Wan 2.7 Image Craft Skill: clean multi-panel or character sheet geometry, authentic fabric micro-texture, natural film grain, and faithful reference preservation.",
    );
  } else if (family === "qwen_image") {
    parts.push(
      "Qwen-Image 3.0 Typography & Layout Skill: sharp poster composition, accurate legible signage/typography placement when requested, clean edge separation and rich color harmony.",
    );
  } else if (family === "nano_banana") {
    parts.push(
      "Nano Banana Reference & Precision Skill: cohesive lighting and strict identity fidelity anchored to supplied character/location references, exact localized edits without hallucinated objects.",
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
  userId?: string;
  db?: Database;
}): Promise<{
  expandedPrompt: string;
  family: ModelPromptFamily;
  mode: LlmProviderMode;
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

  const now = new Date();
  if (input.db && input.userId) {
    const effective = await input.db.transaction((tx) => readEffectivePlan(tx, input.userId!, now));
    const periodStart = resolveCurrentMonthlyWindow(effective.periodStart, now).start;
    const [[{ quoteLlm }], [{ directLlm }]] = await Promise.all([
      input.db
        .select({ quoteLlm: count() })
        .from(generationQuotes)
        .where(
          and(
            eq(generationQuotes.ownerUserId, input.userId),
            eq(generationQuotes.kind, "llm"),
            gte(generationQuotes.createdAt, periodStart),
          ),
        ),
      input.db
        .select({ directLlm: count() })
        .from(aiProviderSpendLedger)
        .where(
          and(
            eq(aiProviderSpendLedger.ownerUserId, input.userId),
            inArray(aiProviderSpendLedger.feature, ["expand_prompt", "sketch_to_shots"]),
            inArray(aiProviderSpendLedger.status, ["RESERVED", "COMMITTED"]),
            gte(aiProviderSpendLedger.createdAt, periodStart),
          ),
        ),
    ]);
    if (Number(quoteLlm) + Number(directLlm) >= effective.limits.monthlyLlmCalls) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }
  }

  const resolvedExpander = input.db
    ? await resolveAvailableModel(input.db, {
        kind: "llm",
        preferredCodes: DEFAULT_PROMPT_EXPANDER_LLM_PRIORITY,
        ignoreGenerationOff: true,
      })
    : null;
  if (input.db && (!resolvedExpander || !isLlmSupportedProvider(resolvedExpander.provider))) {
    throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
  }

  const providerMode = getLlmProviderMode();
  if (providerMode === "mock") {
    await moderateContent({
      live: false,
      stage: "input",
      texts: [
        input.brief,
        input.spatialAnchor,
        input.motivatedLightSource,
        input.blocking,
        input.microBeats?.contact,
        input.microBeats?.draw,
        input.microBeats?.release,
      ],
    });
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
    family === "happywan" || family === "wan_video"
      ? "Emphasize clear second-by-second physical choreography (Contact -> Draw -> Release), spatial blocking relative to the set anchor, grounded weight, and organic camera motion."
      : family === "veo" || family === "gemini_omni"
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
  const defaultEntry = getModelRegistryEntry("llm-qwen-flash");
  const expanderCode = resolvedExpander?.code ?? "llm-qwen-flash";
  const expanderProvider: LlmSupportedProvider =
    resolvedExpander && isLlmSupportedProvider(resolvedExpander.provider)
      ? resolvedExpander.provider
      : "alibaba";
  const expanderEndpoint = resolvedExpander?.endpoint ?? defaultEntry?.endpoint ?? "qwen-3.8-flash";
  const expanderCost = resolvedExpander?.estimatedCostMicroUsd ?? defaultEntry?.estimatedCostMicroUsd ?? 1000;
  let spendId: string | null = null;
  let estimatedSpendMicroUsd = 0;

  if (input.db) {
    const providerCfg = await getEffectiveProviderConfig(input.db, expanderProvider);
    const estimatedMicroUsd = llmBudgetQuote(
      expanderCost,
      1,
      expanderProvider,
      providerCfg.maxJobMicroUsd,
    );
    estimatedSpendMicroUsd = estimatedMicroUsd;
    const reserved = await input.db.transaction((tx) =>
      reserveProviderSpend(tx, {
        provider: expanderProvider,
        ownerUserId: input.userId ?? null,
        feature: "expand_prompt",
        modelCode: expanderCode,
        modelVersion: resolvedExpander?.version ?? 1,
        estimatedMicroUsd,
        now,
      }),
    );
    spendId = reserved.spendId;
  }

  try {
    const completion = await generateLlmCompletion(
      {
        db: input.db,
        modelCode: expanderCode,
        provider: expanderProvider,
        endpoint: expanderEndpoint,
        messages: [
          { role: "system", content: systemInstruction },
          { role: "user", content: userPayload },
        ],
        temperature: 0.4,
        maxOutputTokens: 650,
        logContext: {
          feature: "expand_prompt",
          ownerUserId: input.userId ?? null,
          estimatedCostMicroUsd: estimatedSpendMicroUsd || null,
          processSource: "web",
        },
      },
      () => fallbackExpanded,
    );

    if (input.db && spendId) {
      const actualMicroUsd = calculateLlmActualMicroUsd(expanderCode, completion.usage);
      await commitProviderSpendById(input.db, spendId, {
        actualMicroUsd,
        inputTokens: completion.usage?.inputTokens,
        outputTokens: completion.usage?.outputTokens,
      });
    }

    const cleaned = completion.text.replace(/^["'`]+|["'`]+$/g, "").trim().slice(0, maxChars);
    return {
      expandedPrompt: cleaned || fallbackExpanded,
      family,
      mode: providerMode,
    };
  } catch (error) {
    if (input.db && spendId) {
      if (error instanceof ModerationError && error.stage === "output") {
        await commitProviderSpendById(input.db, spendId, { actualMicroUsd: estimatedSpendMicroUsd }).catch(() => undefined);
      } else {
        await releaseProviderSpendById(input.db, spendId).catch(() => undefined);
      }
    }
    throw error;
  }
}
