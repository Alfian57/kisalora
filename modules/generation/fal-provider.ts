import { createFalClient, type FalClient } from "@fal-ai/client";
import { open } from "node:fs/promises";
import { constants } from "node:fs";
import type { modelCodes } from "./contracts";

export type ModelCode = typeof modelCodes[number];
type ModelParameters = { prompt?: string; text?: string; language?: "en" | "id" };

function getFalClient(): FalClient {
  const key = process.env.FAL_KEY?.trim();
  if (!key) throw new Error("FAL_KEY is not configured.");
  return createFalClient({ credentials: key });
}

export function assertFalConfigured() {
  if (!process.env.FAL_KEY?.trim()) throw new Error("FAL_KEY is not configured.");
}

export function falEndpoint(modelCode: ModelCode) {
  switch (modelCode) {
    case "image-draft": return "fal-ai/flux/schnell";
    case "image-premium": return "fal-ai/nano-banana-2/edit";
    case "video-premium-5s":
    case "video-premium-10s": return "fal-ai/kling-video/v3/standard/image-to-video";
    case "image-reference": return "fal-ai/nano-banana/edit";
    case "video-5s":
    case "video-10s": return "fal-ai/kling-video/v2.5-turbo/standard/image-to-video";
    case "voice-en":
    case "voice-id": return "fal-ai/elevenlabs/tts/multilingual-v2";
  }
}

async function uploadReference(path: string, mime: string) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  let bytes: Buffer;
  try {
    if ((await handle.stat()).size > 15_000_000) throw new Error("Reference image exceeds its upload limit.");
    bytes = await handle.readFile();
  } finally {
    await handle.close();
  }
  return getFalClient().storage.upload(new Blob([new Uint8Array(bytes)], { type: mime }), {
    lifecycle: { expiresIn: "1d" },
  });
}

export async function submitFalGeneration(input: {
  jobId: string;
  modelCode: ModelCode;
  parameters: ModelParameters;
  referencePath?: string;
  referenceMime?: string;
}) {
  assertFalConfigured();
  const client = getFalClient();
  const endpoint = falEndpoint(input.modelCode);
  const tags = { application: "kisalora", kisalora_job_id: input.jobId };
  let response: { request_id: string };
  switch (input.modelCode) {
    case "image-draft":
      response = await client.queue.submit("fal-ai/flux/schnell", {
        input: { prompt: input.parameters.prompt ?? "", image_size: "square_hd", output_format: "png", sync_mode: false },
        storageSettings: { expiresIn: "1d" }, tags,
      });
      break;
    case "image-reference":
      if (!input.referencePath || !input.referenceMime) throw new Error("Approved image reference is required.");
      response = await client.queue.submit("fal-ai/nano-banana/edit", {
        input: {
          image_urls: [await uploadReference(input.referencePath, input.referenceMime)],
          prompt: input.parameters.prompt ?? "", num_images: 1, output_format: "png", limit_generations: true,
        }, storageSettings: { expiresIn: "1d" }, tags,
      });
      break;
    case "image-premium":
      if (!input.referencePath || !input.referenceMime) throw new Error("Approved image reference is required.");
      response = await client.queue.submit(endpoint, {
        input: {
          image_urls: [await uploadReference(input.referencePath, input.referenceMime)],
          prompt: input.parameters.prompt ?? "", num_images: 1, output_format: "png",
          resolution: "1K", limit_generations: true, enable_web_search: false, enable_image_search: false,
        }, storageSettings: { expiresIn: "1d" }, tags,
      });
      break;
    case "video-premium-5s":
    case "video-premium-10s":
      if (!input.referencePath || !input.referenceMime) throw new Error("Approved image reference is required.");
      response = await client.queue.submit(endpoint, {
        input: {
          start_image_url: await uploadReference(input.referencePath, input.referenceMime),
          prompt: input.parameters.prompt ?? "", duration: input.modelCode === "video-premium-5s" ? "5" : "10",
          generate_audio: false, enable_safety_checker: true,
        }, storageSettings: { expiresIn: "1d" }, tags,
      });
      break;
    case "video-5s":
    case "video-10s":
      if (!input.referencePath || !input.referenceMime) throw new Error("Approved image reference is required.");
      response = await client.queue.submit("fal-ai/kling-video/v2.5-turbo/standard/image-to-video", {
        input: {
          image_url: await uploadReference(input.referencePath, input.referenceMime),
          prompt: input.parameters.prompt ?? "", duration: input.modelCode === "video-5s" ? "5" : "10",
          enable_safety_checker: true,
        }, storageSettings: { expiresIn: "1d" }, tags,
      });
      break;
    case "voice-en":
    case "voice-id":
      response = await client.queue.submit("fal-ai/elevenlabs/tts/multilingual-v2", {
        input: {
          text: input.parameters.text ?? "", language_code: input.modelCode === "voice-id" ? "id" : "en",
          voice: process.env.FAL_TTS_VOICE_ID?.trim() || "Rachel",
        }, storageSettings: { expiresIn: "1d" }, tags,
      });
      break;
  }
  if (!response.request_id) throw new Error("fal.ai did not return a queue request identifier.");
  return { endpoint, requestId: response.request_id };
}

export async function waitForFalResult(endpoint: string, requestId: string) {
  const client = getFalClient();
  await client.queue.subscribeToStatus(endpoint, {
    requestId, mode: "polling", timeout: 25 * 60_000, pollBackoff: { initial: 1000, maximum: 10_000, multiplier: 1.5, jitter: 0.2 },
  });
  const result = await client.queue.result(endpoint, { requestId });
  const data: unknown = result.data;
  if (typeof data !== "object" || data === null) throw new Error("fal.ai returned an invalid media result.");
  const record = data as Record<string, unknown>;
  const file = inputFile(record);
  return file.url;
}

function inputFile(record: Record<string, unknown>) {
  const candidate = record.video ?? record.audio
    ?? (Array.isArray(record.images) ? record.images[0] : null);
  if (typeof candidate !== "object" || candidate === null || !("url" in candidate)
    || typeof candidate.url !== "string") throw new Error("fal.ai result did not include an output file.");
  return { url: candidate.url };
}
