import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { listModels } from "@/modules/generation/service";
import { isModelAllowedForPlan } from "@/modules/plans/catalog";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { resolveAutoCameraDirection, type CameraAnglePreset } from "@/modules/story/camera-angles";
import { universeAccessCondition } from "@/modules/universe/service";
import { getModelRegistryEntry } from "@/modules/generation/model-registry";

export const smartAutoSurfaces = [
  "image",
  "video",
  "audio_tts",
  "audio_sfx",
  "audio_music",
  "audio_dialogue",
  "scene",
  "trailer",
  "character",
  "location",
] as const;

export type SmartAutoSurface = (typeof smartAutoSurfaces)[number];

export const smartAutoInput = z.strictObject({
  surface: z.enum(smartAutoSurfaces),
  intentText: z.string().trim().max(1000).default(""),
  locale: z.enum(["en", "id"]).default("en"),
  targetPlatform: z.enum(["youtube", "tiktok", "instagram", "cinema", "square"]).optional(),
});

export type SmartAutoRecommendation = {
  surface: SmartAutoSurface;
  modelCode: string | null;
  modelDisplayName: string | null;
  aspectRatio: string;
  durationSec?: number;
  cameraAngle?: CameraAnglePreset;
  cameraMovement?: string;
  cameraLens?: string;
  cameraSummary?: string;
  tone?: string;
  pacing?: "slow" | "balanced" | "fast";
  shotCount?: number;
  trailerPreset?: "higgsfield_hype" | "viral_social_reel" | "cinematic_teaser" | "product_promo_ad";
  audioPreset?: {
    kind: string;
    durationSec: number;
    instrumental?: boolean;
  };
  suggestedPrompt: string;
  rationale: string;
};

const PREFERRED_MODELS_BY_SURFACE: Record<SmartAutoSurface, readonly string[]> = {
  image: ["image-wan-standard", "image-reference", "image-qwen-text", "image-draft", "image-nexabot-muse2", "image-nano-banana-3", "image-wan-pro"],
  video: ["video-preview-4s", "video-happywan-draft", "video-omni-flash", "video-wan-standard", "video-nexabot-omni", "video-nexabot-muse2", "video-veo-fast-8s", "video-veo-pro-8s"],
  audio_tts: ["voice-en", "voice-id", "voice-flash", "voice-v3", "voice-nexabot"],
  audio_sfx: ["audio-sfx", "audio-nexabot-sfx"],
  audio_music: ["audio-music", "audio-nexabot-music"],
  audio_dialogue: ["audio-dialogue", "voice-nexabot"],
  scene: ["llm-qwen-flash", "llm-gemini-flash-lite", "llm-qwen-plus", "llm-gemini-flash", "llm-qwen-max", "llm-gemini-pro", "llm-nexabot-chat"],
  trailer: ["video-omni-flash", "video-happywan-draft", "video-wan-standard", "video-nexabot-muse2", "video-nexabot-omni", "video-preview-4s", "video-veo-fast-8s", "video-veo-pro-8s"],
  character: ["image-wan-standard", "image-reference", "image-nano-banana-3", "image-qwen-text", "image-nexabot-muse2", "image-draft", "image-wan-pro"],
  location: ["image-wan-standard", "image-reference", "image-qwen-text", "image-nexabot-muse2", "image-nano-banana-3", "image-draft", "image-wan-pro"],
};

function pickAspectRatio(surface: SmartAutoSurface, platform?: string, intent = ""): string {
  if (platform === "tiktok" || platform === "instagram") return "9:16";
  if (platform === "square") return "1:1";
  if (platform === "youtube" || platform === "cinema") return "16:9";
  if (/(vertical|reel|tiktok|shorts|portrait|hp|vertikal)/i.test(intent)) return "9:16";
  if (surface === "character" || surface === "location") return "16:9";
  if (surface === "trailer") return "9:16";
  return "16:9";
}

function inferTone(genre: string, intent: string): string {
  const hay = `${genre} ${intent}`.toLowerCase();
  if (/(horror|seram|hantu|mencekam)/.test(hay)) return "horror";
  if (/(cyber|neon|sci-fi|scifi|futur)/.test(hay)) return "cyberpunk";
  if (/(anime|manga)/.test(hay)) return "anime";
  if (/(action|battle|fight|chase|tarung|kejar|aksi)/.test(hay)) return "action";
  if (/(romance|love|cinta|romantis)/.test(hay)) return "romance";
  if (/(comedy|funny|lucu|komedi)/.test(hay)) return "comedy";
  if (/(fantasy|magic|kingdom|fantasi|sihir)/.test(hay)) return "fantasy";
  if (/(mystery|detective|misteri)/.test(hay)) return "mystery";
  return "cinematic";
}

export async function resolveSmartAuto(
  ownerId: string,
  universeId: string,
  raw: z.infer<typeof smartAutoInput>,
): Promise<SmartAutoRecommendation> {
  const input = smartAutoInput.parse(raw);
  const db = getDatabase();
  const [universe] = await db
    .select({
      id: universes.id,
      ownerUserId: universes.ownerUserId,
      name: universes.name,
      genre: universes.genre,
      description: universes.description,
      projectLanguage: universes.projectLanguage,
    })
    .from(universes)
    .where(and(eq(universes.id, universeId), universeAccessCondition(ownerId), isNull(universes.deletedAt)))
    .limit(1);
  if (!universe) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const [effective, activeModels] = await Promise.all([
    db.transaction((tx) => readEffectivePlan(tx, universe.ownerUserId)),
    listModels(db),
  ]);

  const genericModels = activeModels.filter(
    (m) =>
      m.code !== "video-lipsync"
      && m.code !== "audio-scribe"
      && !m.capabilities?.hiddenFromGenericPicker
      && !m.capabilities?.requiresVideoInput,
  );
  const activeByCode = new Map(genericModels.map((m) => [m.code, m]));
  const preferred = PREFERRED_MODELS_BY_SURFACE[input.surface];
  let chosen = preferred
    .map((code) => activeByCode.get(code))
    .find((m) => m && isModelAllowedForPlan(effective.limits, m.code));
  if (!chosen) {
    const fallbackKind = input.surface === "scene"
      ? "llm"
      : input.surface === "video" || input.surface === "trailer"
        ? "video"
        : input.surface.startsWith("audio_")
          ? "audio"
          : "image";
    chosen = genericModels.find((m) => m.kind === fallbackKind && isModelAllowedForPlan(effective.limits, m.code));
  }

  const aspectRatio = pickAspectRatio(input.surface, input.targetPlatform, input.intentText);
  const tone = inferTone(universe.genre, input.intentText);
  const cam = resolveAutoCameraDirection({
    action: input.intentText || universe.description || universe.name,
    tone,
    fastPaced: input.surface === "trailer",
  });
  const isId = input.locale === "id";
  const baseTopic = input.intentText || universe.description || universe.name;

  const suggestedPrompt = (() => {
    switch (input.surface) {
      case "audio_sfx":
        return isId
          ? `Efek suara sinematik atmosferik untuk ${baseTopic}, detail jernih kualitas studio`
          : `Cinematic atmospheric sound effect for ${baseTopic}, crisp studio foley detail`;
      case "audio_music":
        return isId
          ? `Musik latar ${tone} penuh emosi dan energi dinamis untuk dunia ${universe.name}`
          : `Dynamic ${tone} original soundtrack score tailored for ${universe.name}`;
      case "audio_tts":
      case "audio_dialogue":
        return isId
          ? `Selamat datang di ${universe.name}. Saatnya memulai babak paling menentukan dari kisah ini.`
          : `Welcome to ${universe.name}. The defining chapter of this story begins right now.`;
      case "trailer":
        return isId
          ? `Trailer cepat bergaya iklan modern untuk ${universe.name}: hook tajam, potongan ritmis, dan klimaks dramatis.`
          : `High-impact fast-cut promo trailer for ${universe.name}: sharp visual hook, whip-cut rhythm, and bold payoff.`;
      default:
        return isId
          ? `${baseTopic}. Komposisi ${cam.summary}, pencahayaan sinematik ${tone}.`
          : `${baseTopic}. Framed with ${cam.summary}, cohesive ${tone} cinematic lighting.`;
    }
  })();

  const entry = chosen ? getModelRegistryEntry(chosen.code) : null;
  const durationSec = input.surface === "video"
    ? 5
    : input.surface === "audio_sfx"
      ? 4
      : input.surface === "audio_music"
        ? 30
        : input.surface === "trailer"
          ? 15
          : undefined;

  return {
    surface: input.surface,
    modelCode: chosen?.code ?? null,
    modelDisplayName: chosen?.displayName ?? entry?.displayName ?? null,
    aspectRatio,
    durationSec,
    cameraAngle: cam.angle,
    cameraMovement: cam.movement,
    cameraLens: cam.lens,
    cameraSummary: cam.summary,
    tone,
    pacing: input.surface === "trailer" ? "fast" : "balanced",
    shotCount: input.surface === "trailer" ? 8 : 4,
    trailerPreset: aspectRatio === "9:16" ? "higgsfield_hype" : "cinematic_teaser",
    audioPreset: input.surface.startsWith("audio_")
      ? { kind: input.surface.replace("audio_", ""), durationSec: durationSec ?? 10, instrumental: input.surface === "audio_music" }
      : undefined,
    suggestedPrompt: suggestedPrompt.slice(0, 800),
    rationale: isId
      ? `Mode Otomatis memilih model terbaik untuk paket ${effective.code} (${chosen?.displayName ?? "default"}), rasio ${aspectRatio}, dan komposisi ${cam.angle.replaceAll("_", " ")}.`
      : `Smart Auto selected the optimal ${effective.code}-tier model (${chosen?.displayName ?? "default"}), ${aspectRatio} frame, and ${cam.angle.replaceAll("_", " ")} camera direction.`,
  };
}
