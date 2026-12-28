export type ModelBrandInfo = {
  id: "flux" | "openai" | "gemini" | "bytedance" | "kling" | "deepseek" | "claude" | "elevenlabs";
  label: string;
  logoSrc: string;
};

const brands: Record<ModelBrandInfo["id"], ModelBrandInfo> = {
  flux: { id: "flux", label: "FLUX", logoSrc: "/brand/models/flux.svg" },
  openai: { id: "openai", label: "OpenAI", logoSrc: "/brand/models/openai.svg" },
  gemini: { id: "gemini", label: "Google Gemini", logoSrc: "/brand/models/gemini.svg" },
  bytedance: { id: "bytedance", label: "ByteDance", logoSrc: "/brand/models/bytedance.svg" },
  kling: { id: "kling", label: "Kling AI", logoSrc: "/brand/models/kling.svg" },
  deepseek: { id: "deepseek", label: "DeepSeek", logoSrc: "/brand/models/deepseek.svg" },
  claude: { id: "claude", label: "Anthropic Claude", logoSrc: "/brand/models/claude.svg" },
  elevenlabs: { id: "elevenlabs", label: "ElevenLabs", logoSrc: "/brand/models/elevenlabs.svg" },
};

export function getModelBrand(code: string, endpoint?: string | null, displayName?: string | null): ModelBrandInfo {
  const haystack = `${code} ${endpoint ?? ""} ${displayName ?? ""}`.toLowerCase();

  if (haystack.includes("claude") || haystack.includes("anthropic")) return brands.claude;
  if (haystack.includes("deepseek")) return brands.deepseek;
  if (haystack.includes("bytedance") || haystack.includes("seedance") || haystack.includes("seedream")) {
    return brands.bytedance;
  }
  if (haystack.includes("gpt") || haystack.includes("openai")) return brands.openai;
  if (
    haystack.includes("gemini")
    || haystack.includes("google")
    || haystack.includes("veo")
    || haystack.includes("nano-banana")
    || haystack.includes("nano banana")
  ) {
    return brands.gemini;
  }
  if (haystack.includes("kling")) return brands.kling;
  if (haystack.includes("flux")) return brands.flux;
  if (haystack.includes("elevenlabs") || code.startsWith("voice-") || code.startsWith("audio-") || code === "video-lipsync" || code === "video-avatar-5s") {
    return brands.elevenlabs;
  }
  return brands.elevenlabs;
}
