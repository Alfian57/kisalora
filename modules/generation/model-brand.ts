import { getModelRegistryEntry } from "./model-registry";

export type ModelBrandInfo = {
  id: "google" | "alibaba" | "elevenlabs" | "nexabot";
  label: string;
  logoSrc: string;
};

const brands: Record<ModelBrandInfo["id"], ModelBrandInfo> = {
  google: { id: "google", label: "Google Vertex AI", logoSrc: "/brand/models/gemini.svg" },
  alibaba: { id: "alibaba", label: "Alibaba Model Studio", logoSrc: "/brand/models/alibaba.svg" },
  elevenlabs: { id: "elevenlabs", label: "ElevenLabs", logoSrc: "/brand/models/elevenlabs.svg" },
  nexabot: { id: "nexabot", label: "NexaBot", logoSrc: "/brand/models/nexabot.svg" },
};

export function getModelBrand(code: string, endpoint?: string | null, displayName?: string | null): ModelBrandInfo {
  const registered = getModelRegistryEntry(code);
  if (registered?.provider === "alibaba") return brands.alibaba;
  if (registered?.provider === "vertex") return brands.google;
  if (registered?.provider === "elevenlabs") return brands.elevenlabs;
  if (registered?.provider === "nexabot") return brands.nexabot;

  const haystack = `${code} ${endpoint ?? ""} ${displayName ?? ""}`.toLowerCase();

  if (haystack.includes("nexabot") || haystack.includes("nexavids") || haystack.includes("muse 2")) {
    return brands.nexabot;
  }

  if (
    haystack.includes("alibaba")
    || haystack.includes("qwen")
    || haystack.includes("wan")
    || haystack.includes("happywan")
    || haystack.includes("z-image")
  ) {
    return brands.alibaba;
  }

  if (
    haystack.includes("elevenlabs")
    || haystack.includes("eleven_")
    || haystack.includes("scribe")
    || haystack.includes("dubbing")
    || haystack.includes("lipsync")
    || haystack.startsWith("voice-")
    || haystack.startsWith("audio-")
  ) {
    return brands.elevenlabs;
  }

  return brands.google;
}
