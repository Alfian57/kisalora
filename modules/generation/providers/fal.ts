import { createFalClient, type FalClient } from "@fal-ai/client";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { getModelRegistryEntry, type AspectRatio } from "../model-registry";
import type { ReferenceFileInput } from "./types";

function getFalClient(): FalClient {
  const key = process.env.FAL_KEY?.trim();
  if (!key) throw new Error("FAL_KEY is not configured.");
  return createFalClient({ credentials: key });
}

export function assertFalConfigured() {
  if (!process.env.FAL_KEY?.trim()) throw new Error("FAL_KEY is not configured.");
}

export function falEndpoint(modelCode: string): string {
  const entry = getModelRegistryEntry(modelCode);
  if (!entry || entry.provider !== "fal") {
    throw new Error(`Unsupported fal.ai model code: ${modelCode}`);
  }
  return entry.endpoint;
}

function toFalImageSize(aspectRatio?: AspectRatio): string {
  switch (aspectRatio) {
    case "16:9":
      return "landscape_16_9";
    case "9:16":
      return "portrait_16_9";
    case "4:3":
      return "landscape_4_3";
    case "3:4":
      return "portrait_4_3";
    default:
      return "square_hd";
  }
}

async function uploadReference(client: FalClient, ref: ReferenceFileInput): Promise<string> {
  const handle = await open(ref.path, constants.O_RDONLY | constants.O_NOFOLLOW);
  let bytes: Buffer;
  try {
    if ((await handle.stat()).size > 15_000_000) {
      throw new Error("Reference image exceeds its upload limit.");
    }
    bytes = await handle.readFile();
  } finally {
    await handle.close();
  }
  return client.storage.upload(new Blob([new Uint8Array(bytes)], { type: ref.mime }), {
    lifecycle: { expiresIn: "1d" },
  });
}

export async function submitFalGeneration(input: {
  jobId: string;
  modelCode: string;
  endpointOverride?: string;
  parameters: {
    prompt?: string;
    negativePrompt?: string;
    text?: string;
    language?: "en" | "id";
    aspectRatio?: AspectRatio;
  };
  references?: ReferenceFileInput[];
  referencePath?: string;
  referenceMime?: string;
}) {
  assertFalConfigured();
  const client = getFalClient();
  const entry = getModelRegistryEntry(input.modelCode);
  const endpoint = input.endpointOverride || falEndpoint(input.modelCode);
  const tags = { application: "kisalora", kisalora_job_id: input.jobId };

  const refs: ReferenceFileInput[] = input.references && input.references.length > 0
    ? input.references
    : input.referencePath && input.referenceMime
      ? [{ path: input.referencePath, mime: input.referenceMime }]
      : [];

  const uploadAll = () => Promise.all(refs.map((ref) => uploadReference(client, ref)));
  const prompt = input.parameters.prompt ?? "";
  const negativePrompt = input.parameters.negativePrompt?.trim();
  const durationSeconds = entry?.capabilities.durationSeconds ?? 5;

  let response: { request_id: string };
  switch (input.modelCode) {
    case "image-draft":
      response = await client.queue.submit(endpoint, {
        input: {
          prompt,
          image_size: toFalImageSize(input.parameters.aspectRatio),
          output_format: "png",
          sync_mode: false,
        },
        storageSettings: { expiresIn: "1d" },
        tags,
      });
      break;
    case "image-gpt-mini":
    case "image-gpt-1-5": {
      const payload: Record<string, unknown> = {
        prompt,
        image_size: toFalImageSize(input.parameters.aspectRatio),
        output_format: "png",
        num_images: 1,
      };
      if (refs.length > 0) payload.image_urls = await uploadAll();
      response = await client.queue.submit(endpoint, {
        input: payload,
        storageSettings: { expiresIn: "1d" },
        tags,
      });
      break;
    }
    case "image-reference":
      if (refs.length === 0) throw new Error("Approved image reference is required.");
      response = await client.queue.submit(endpoint, {
        input: {
          image_urls: await uploadAll(),
          prompt,
          num_images: 1,
          output_format: "png",
          aspect_ratio: input.parameters.aspectRatio ?? "1:1",
          limit_generations: true,
        },
        storageSettings: { expiresIn: "1d" },
        tags,
      });
      break;
    case "image-premium":
      if (refs.length === 0) throw new Error("Approved image reference is required.");
      response = await client.queue.submit(endpoint, {
        input: {
          image_urls: await uploadAll(),
          prompt,
          num_images: 1,
          output_format: "png",
          resolution: "1K",
          aspect_ratio: input.parameters.aspectRatio ?? "1:1",
          limit_generations: true,
          enable_web_search: false,
          enable_image_search: false,
        },
        storageSettings: { expiresIn: "1d" },
        tags,
      });
      break;
    case "video-seedance-lite-5s":
    case "video-seedance-pro-5s": {
      if (refs.length === 0) throw new Error("Approved image reference is required.");
      const [firstUrl] = await uploadAll();
      response = await client.queue.submit(endpoint, {
        input: {
          image_url: firstUrl,
          prompt,
          duration: String(durationSeconds),
          resolution: entry?.capabilities.resolution ?? "480p",
        },
        storageSettings: { expiresIn: "1d" },
        tags,
      });
      break;
    }
    case "video-omni-5s": {
      if (refs.length === 0) throw new Error("Approved image reference is required.");
      const [firstUrl] = await uploadAll();
      response = await client.queue.submit(endpoint, {
        input: {
          image_url: firstUrl,
          prompt,
        },
        storageSettings: { expiresIn: "1d" },
        tags,
      });
      break;
    }
    case "video-5s":
    case "video-10s": {
      if (refs.length === 0) throw new Error("Approved image reference is required.");
      const [firstUrl] = await uploadAll();
      response = await client.queue.submit(endpoint, {
        input: {
          image_url: firstUrl,
          prompt,
          duration: String(durationSeconds),
          ...(negativePrompt ? { negative_prompt: negativePrompt } : {}),
          enable_safety_checker: true,
        },
        storageSettings: { expiresIn: "1d" },
        tags,
      });
      break;
    }
    case "video-premium-5s":
    case "video-premium-10s": {
      if (refs.length === 0) throw new Error("Approved image reference is required.");
      const [firstUrl] = await uploadAll();
      response = await client.queue.submit(endpoint, {
        input: {
          start_image_url: firstUrl,
          prompt,
          duration: String(durationSeconds),
          ...(negativePrompt ? { negative_prompt: negativePrompt } : {}),
          generate_audio: false,
          enable_safety_checker: true,
        },
        storageSettings: { expiresIn: "1d" },
        tags,
      });
      break;
    }
    case "voice-en":
    case "voice-id":
      response = await client.queue.submit(endpoint, {
        input: {
          text: input.parameters.text ?? "",
          language_code: input.modelCode === "voice-id" ? "id" : "en",
          voice: process.env.FAL_TTS_VOICE_ID?.trim() || "Rachel",
        },
        storageSettings: { expiresIn: "1d" },
        tags,
      });
      break;
    default:
      throw new Error(`Unsupported fal.ai model code: ${input.modelCode}`);
  }
  if (!response.request_id) {
    throw new Error("fal.ai did not return a queue request identifier.");
  }
  return { endpoint, requestId: response.request_id };
}

export async function waitForFalResult(endpoint: string, requestId: string) {
  const client = getFalClient();
  await client.queue.subscribeToStatus(endpoint, {
    requestId,
    mode: "polling",
    timeout: 25 * 60_000,
    pollBackoff: { initial: 1000, maximum: 10_000, multiplier: 1.5, jitter: 0.2 },
  });
  const result = await client.queue.result(endpoint, { requestId });
  const data: unknown = result.data;
  if (typeof data !== "object" || data === null) {
    throw new Error("fal.ai returned an invalid media result.");
  }
  const file = extractOutputFile(data as Record<string, unknown>);
  return file.url;
}

function extractOutputFile(record: Record<string, unknown>) {
  const candidate =
    record.video ??
    record.audio ??
    (Array.isArray(record.images) ? record.images[0] : null);
  if (
    typeof candidate !== "object" ||
    candidate === null ||
    !("url" in candidate) ||
    typeof candidate.url !== "string"
  ) {
    throw new Error("fal.ai result did not include an output file.");
  }
  return { url: candidate.url };
}
