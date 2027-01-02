import { activeAiProviders, type ActiveAiProvider } from "../model-registry";
import { alibabaMediaAdapter } from "./alibaba";
import { elevenLabsMediaAdapter } from "./elevenlabs";
import { nexabotMediaAdapter } from "./nexabot";
import type { MediaProviderAdapter } from "./types";
import { vertexMediaAdapter } from "./vertex";

const mediaAdapters: Readonly<Record<ActiveAiProvider, MediaProviderAdapter>> = {
  elevenlabs: elevenLabsMediaAdapter,
  vertex: vertexMediaAdapter,
  alibaba: alibabaMediaAdapter,
  nexabot: nexabotMediaAdapter,
};

export function getMediaProviderAdapter(provider: ActiveAiProvider): MediaProviderAdapter {
  return mediaAdapters[provider];
}

export function isActiveAiProvider(value: string): value is ActiveAiProvider {
  return (activeAiProviders as readonly string[]).includes(value);
}
