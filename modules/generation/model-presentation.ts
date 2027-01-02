import type { ModelKind, ModelTier } from "./model-registry";

type LocalizedHint = {
  en: string;
  id: string;
};

const MODEL_BEST_FOR: Readonly<Record<string, LocalizedHint>> = {
  "image-draft": {
    en: "Fastest low-cost visual drafts (no reference input)",
    id: "Draf visual paling cepat dan hemat (tanpa input referensi)",
  },
  "image-wan-standard": {
    en: "Best value 2K character sheets & 4–6 shot storyboard sheets",
    id: "Paling hemat untuk sheet karakter 2K & storyboard 4–6 shot",
  },
  "image-qwen-text": {
    en: "Crisp on-image typography, title cards, and poster edits",
    id: "Tipografi tajam pada gambar, kartu judul, dan edit poster",
  },
  "image-reference": {
    en: "High-fidelity character identity locking (up to 14 refs)",
    id: "Mengunci identitas karakter lintas shot (hingga 14 ref)",
  },
  "image-nano-banana-3": {
    en: "Studio-grade keyframes & localized mask inpainting",
    id: "Keyframe kualitas studio & mask inpainting terlokalisasi",
  },
  "image-wan-pro": {
    en: "4K multi-reference scene edits & intricate detail control",
    id: "Edit adegan multi-referensi 4K dengan kontrol detail tinggi",
  },
  "video-preview-4s": {
    en: "Low-cost 4s 720p motion check before committing full clips",
    id: "Cek gerak 4 dtk 720p paling hemat sebelum render final",
  },
  "video-happywan-draft": {
    en: "Best value multi-reference clip for recurring characters",
    id: "Video multi-referensi paling hemat untuk karakter berulang",
  },
  "video-omni-flash": {
    en: "Balanced 720p/1080p clips with optional native scene audio",
    id: "Klip 720p/1080p seimbang dengan opsi audio adegan bawaan",
  },
  "video-wan-standard": {
    en: "Production clips with driving audio & start–end frame lock",
    id: "Klip produksi dengan audio pemicu & kunci start–end frame",
  },
  "video-veo-fast-8s": {
    en: "Fast cinematic 4–8s shots with strong camera motion",
    id: "Shot sinematik 4–8 dtk cepat dengan gerak kamera stabil",
  },
  "video-veo-pro-8s": {
    en: "Flagship cinema fidelity for hero scenes and finales",
    id: "Kualitas sinema tertinggi untuk adegan utama dan klimaks",
  },
  "video-lipsync": {
    en: "Per-second synthetic lip-sync aligned to approved voice",
    id: "Sinkronisasi bibir sintetis per detik dari audio disetujui",
  },
  "llm-qwen-flash": {
    en: "Fastest 1-credit scene breakdowns & vision sketch parsing",
    id: "Paling cepat (1 cr) untuk breakdown adegan & baca sketsa",
  },
  "llm-gemini-flash-lite": {
    en: "Lightweight structured scene & shot planning",
    id: "Perencanaan struktur adegan dan shot yang ringan",
  },
  "llm-qwen-plus": {
    en: "Balanced dialogue nuance and multi-scene pacing",
    id: "Dialog lebih natural dan ritme antar-adegan seimbang",
  },
  "llm-gemini-flash": {
    en: "Multimodal visual continuity & reference QA checks",
    id: "Pemeriksaan kontinuitas visual multimodal & QA referensi",
  },
  "llm-qwen-max": {
    en: "Deep plot reasoning and complex multi-character scripts",
    id: "Penalaran alur mendalam untuk naskah banyak karakter",
  },
  "llm-gemini-pro": {
    en: "Flagship reasoning for full-season story arcs",
    id: "Penalaran tertinggi untuk struktur arc satu musim penuh",
  },
  "voice-flash": {
    en: "Fastest low-cost narration drafts (half standard TTS cost)",
    id: "Narasi draf paling hemat dan cepat (setengah biaya standar)",
  },
  "voice-en": {
    en: "Natural English narration & recurring character dialogue",
    id: "Narasi bahasa Inggris natural & dialog karakter serial",
  },
  "voice-id": {
    en: "Natural Indonesian narration & recurring character dialogue",
    id: "Narasi bahasa Indonesia natural & dialog karakter serial",
  },
  "voice-v3": {
    en: "Expressive acting tones and dramatic voice performance",
    id: "Intonasi akting ekspresif dan performa suara dramatis",
  },
  "audio-dialogue": {
    en: "Batch up to 20 scene dialogue lines in a single call",
    id: "Batch hingga 20 baris dialog satu adegan dalam 1 proses",
  },
  "audio-sfx": {
    en: "Atmospheric foley, ambience, and loopable sound effects",
    id: "Foley atmosferik, ambien adegan, dan efek suara loop",
  },
  "audio-music": {
    en: "Original background scores (30s blocks, instrumental option)",
    id: "Musik latar orisinal (blok 30 dtk, opsi instrumental)",
  },
  "audio-voice-design": {
    en: "Design original fictional character voices from a prompt",
    id: "Rancang suara karakter fiksi orisinal langsung dari deskripsi",
  },
  "image-nexabot-muse2": {
    en: "Low-cost 2K image generation via NexaVids 2.0 (up to 10 refs)",
    id: "Generasi gambar 2K hemat lewat NexaVids 2.0 (hingga 10 ref)",
  },
  "video-nexabot-omni": {
    en: "Flat-rate 3–15s 720p/1080p video via NexaBot Omni Flash 1.2",
    id: "Video tarif flat 3–15 dtk 720p/1080p lewat NexaBot Omni Flash 1.2",
  },
  "video-nexabot-muse2": {
    en: "Flat-rate 4–30s multi-reference video with audio via Muse 2.0",
    id: "Video tarif flat 4–30 dtk multi-referensi dengan audio lewat Muse 2.0",
  },
  "llm-nexabot-chat": {
    en: "Text-only Nexa LLM for story planning, prompts, and support chat",
    id: "Nexa LLM berbasis teks untuk naskah, prompt, dan support chat",
  },
  "voice-nexabot": {
    en: "Low-cost ElevenLabs v4 narration & dialogue via NexaBot",
    id: "Narasi & dialog ElevenLabs v4 hemat lewat NexaBot",
  },
  "audio-nexabot-sfx": {
    en: "Loopable cinematic sound effects & room-tone via NexaBot",
    id: "Efek suara sinematik & room-tone loopable lewat NexaBot",
  },
  "audio-nexabot-music": {
    en: "Original mood-driven background music clips via NexaBot",
    id: "Musik latar orisinal berbasis mood lewat NexaBot",
  },
};

const RECOMMENDED_ORDER_BY_KIND: Record<ModelKind, readonly string[]> = {
  image: ["image-wan-standard", "image-reference", "image-draft", "image-nexabot-muse2"],
  video: ["video-preview-4s", "video-happywan-draft", "video-omni-flash", "video-wan-standard", "video-nexabot-muse2", "video-nexabot-omni"],
  llm: ["llm-qwen-flash", "llm-gemini-flash-lite", "llm-qwen-plus", "llm-nexabot-chat"],
  audio: ["voice-en", "voice-id", "voice-flash", "audio-dialogue", "voice-nexabot"],
};

export function getModelBestFor(code: string, locale: string): string | undefined {
  const hint = MODEL_BEST_FOR[code];
  if (!hint) return undefined;
  return locale.toLowerCase().startsWith("id") ? hint.id : hint.en;
}

export function formatModelTierLabel(tier: ModelTier, locale: string): string {
  const isId = locale.toLowerCase().startsWith("id");
  if (tier === "draft") return isId ? "Draf" : "Draft";
  if (tier === "premium") return "Pro";
  return isId ? "Standar" : "Standard";
}

export function pickRecommendedModelCode<T extends { code: string; allowedByPlan?: boolean }>(
  models: readonly T[],
  kind: ModelKind,
  locale: string,
): string | undefined {
  const allowed = models.filter((m) => m.allowedByPlan !== false);
  const pool = allowed.length > 0 ? allowed : models;
  if (pool.length === 0) return undefined;

  const isId = locale.toLowerCase().startsWith("id");
  const baseOrder =
    kind === "audio" && isId
      ? ["voice-id", "voice-en", "voice-flash", "audio-dialogue", "voice-nexabot"]
      : RECOMMENDED_ORDER_BY_KIND[kind];

  for (const preferred of baseOrder) {
    const match = pool.find((m) => m.code === preferred);
    if (match) return match.code;
  }
  return pool[0]?.code;
}
