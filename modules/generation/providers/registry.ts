import type { ActiveAiProvider } from "../model-registry";
import { alibabaMediaAdapter } from "./alibaba";
import { elevenLabsMediaAdapter } from "./elevenlabs";
import type { MediaProviderAdapter } from "./types";
import { vertexMediaAdapter } from "./vertex";

const mediaAdapters: Readonly<Record<ActiveAiProvider, MediaProviderAdapter>> = {
  elevenlabs: elevenLabsMediaAdapter,
  vertex: vertexMediaAdapter,
  alibaba: alibabaMediaAdapter,
};

export function getMediaProviderAdapter(provider: ActiveAiProvider): MediaProviderAdapter {
  return mediaAdapters[provider];
}

export function isActiveAiProvider(value: string): value is ActiveAiProvider {
  return value === "elevenlabs" || value === "vertex" || value === "alibaba";
}
