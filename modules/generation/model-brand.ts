import { getModelRegistryEntry } from "./model-registry";

export type ModelBrandInfo = {
  id: "google" | "alibaba" | "elevenlabs";
  label: string;
  logoSrc: string;
};

const brands: Record<ModelBrandInfo["id"], ModelBrandInfo> = {
  google: { id: "google", label: "Google Vertex AI", logoSrc: "/brand/models/gemini.svg" },
  alibaba: { id: "alibaba", label: "Alibaba Model Studio", logoSrc: "/brand/models/alibaba.svg" },
  elevenlabs: { id: "elevenlabs", label: "ElevenLabs", logoSrc: "/brand/models/elevenlabs.svg" },
};

export function getModelBrand(code: string, endpoint?: string | null, displayName?: string | null): ModelBrandInfo {
  const registered = getModelRegistryEntry(code);
  if (registered?.provider === "alibaba") return brands.alibaba;
  if (registered?.provider === "vertex") return brands.google;
  if (registered?.provider === "elevenlabs") return brands.elevenlabs;

  const haystack = `${code} ${endpoint ?? ""} ${displayName ?? ""}`.toLowerCase();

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
