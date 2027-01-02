import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
import { z } from "zod";
import { ApiError } from "@/lib/api-error";
import { getDeploymentName, paymentAvailable, getPaymentProviderMode, generationAvailable } from "@/lib/config";
import { dodoClient } from "@/modules/billing/dodo-provider";
import { assertSafeGenerationInputs } from "./safety";

export const CONTENT_POLICY_VERSION = "dodo-2026-12-v1";
const run = promisify(execFile);
const modeSchema = z.enum(["off", "test", "live"]);
const verdictSchema = z.object({
  decision: z.enum(["allow", "flag", "deny"]),
  mock: z.boolean().optional(),
});

export class ModerationError extends ApiError {
  constructor(readonly stage: "input" | "output", unavailable = false) {
    super(unavailable ? 503 : 422, unavailable ? "MODERATION_UNAVAILABLE" : "CONTENT_POLICY_VIOLATION",
      unavailable ? "errors.unavailable" : "errors.contentPolicyViolation");
  }
}

export function moderationMode(live: boolean, stage: "input" | "output" = "input") {
  const parsed = modeSchema.safeParse(process.env.DODO_MODERATION_MODE?.trim() || "off");
  if (!parsed.success) {
    throw new ModerationError(stage, true);
  }
  const configured = parsed.data;
  if (live) {
    if (configured !== "live" || getDeploymentName() !== "production" || getPaymentProviderMode() !== "live" || !paymentAvailable() || !generationAvailable()) {
      throw new ModerationError(stage, true);
    }
    return "live" as const;
  }
  // Test verdicts must never authorize a real provider call.
  return configured === "test" && ["development", "test", "staging"].includes(getDeploymentName()) ? "test" as const : "off" as const;
}

function textChunks(text: string): string[] {
  const chars = Array.from(text);
  const chunks: string[] = [];
  for (let offset = 0; offset < chars.length; offset += 7500) {
    // Overlap text boundaries to preserve nearby context.
    chunks.push(chars.slice(Math.max(0, offset - 200), offset + 7500).join(""));
  }
  return chunks;
}

async function screen(
  mode: "test" | "live", stage: "input" | "output", payload: { text?: string; image?: string },
) {
  const requestId = randomUUID();
  let parsed: z.infer<typeof verdictSchema>;
  try {
    const response = await dodoClient(mode).moderation.screen({ ...payload, request_id: requestId });
    parsed = verdictSchema.parse(response);
  } catch (error) {
    const status = typeof (error as { status?: unknown } | null)?.status === "number"
      ? (error as { status: number }).status
      : undefined;
    console.error("[moderation] Dodo screening request failed.", {
      mode,
      stage,
      requestId,
      kind: payload.image ? "image" : "text",
      status,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    throw new ModerationError(stage, true);
  }
  if (mode === "live" && parsed.mock === true) throw new ModerationError(stage, true);
  if (parsed.decision !== "allow") throw new ModerationError(stage);
}

async function encodeImage(input: string | Buffer): Promise<string> {
  const normalized = await sharp(input, { limitInputPixels: 24_000_000, failOn: "warning" })
    .rotate()
    .resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "white" })
    .toBuffer({ resolveWithObject: true });
  let pipeline = sharp(normalized.data);
  if (normalized.info.width < 32 || normalized.info.height < 32) {
    pipeline = pipeline.resize({
      width: Math.max(normalized.info.width, 32),
      height: Math.max(normalized.info.height, 32),
      fit: "contain",
      background: "white",
    });
  }
  const bytes = await pipeline.jpeg({ quality: 85 }).toBuffer();
  if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new Error("Invalid moderation image.");
  return bytes.toString("base64");
}

export type ModerationMedia = { path: string; mime: string };

async function videoFrames(path: string): Promise<Buffer[]> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-protocol_whitelist", "file,pipe", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", path], { timeout: 15_000 });
  const duration = Number(stdout.trim());
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Invalid moderation video.");
  const offsets = [...new Set([0, duration * 0.33, duration * 0.66, duration * 0.9].map((value) => Number(value.toFixed(3))))];
  const frames: Buffer[] = [];
  for (const at of offsets) {
    const result = await run("ffmpeg", ["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-ss", String(at), "-i", path, "-frames:v", "1", "-vf", "scale=1024:1024:force_original_aspect_ratio=decrease", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"], { encoding: "buffer", maxBuffer: 5 * 1024 * 1024, timeout: 20_000 });
    if (!result.stdout.length) throw new Error("Invalid moderation frame.");
    frames.push(result.stdout);
  }
  return frames;
}

export async function moderateContent(input: {
  live: boolean;
  stage: "input" | "output";
  texts?: ReadonlyArray<string | null | undefined>;
  media?: ReadonlyArray<ModerationMedia | null | undefined>;
  inlineImages?: ReadonlyArray<{ base64Data: string }>;
}) {
  try {
    assertSafeGenerationInputs(input.texts ?? []);
  } catch {
    throw new ModerationError(input.stage);
  }
  const mode = moderationMode(input.live, input.stage);
  if (mode === "off") return;
  try {
    const text = (input.texts ?? []).map((value) => value?.trim() ?? "").filter(Boolean).join("\n");
    if (text.length > 0) {
      for (const chunk of textChunks(text)) await screen(mode, input.stage, { text: chunk });
    }
    for (const reference of input.media ?? []) {
      if (!reference) continue;
      if (reference.mime.startsWith("image/")) {
        await screen(mode, input.stage, { image: await encodeImage(reference.path) });
      } else if (reference.mime.startsWith("video/")) {
        for (const frame of await videoFrames(reference.path)) await screen(mode, input.stage, { image: await encodeImage(frame) });
      }
      // Dodo screens text and still images. Audio identity restrictions are enforced using provenance.
    }
    for (const image of input.inlineImages ?? []) {
      await screen(mode, input.stage, { image: await encodeImage(Buffer.from(image.base64Data, "base64")) });
    }
  } catch (error) {
    if (error instanceof ModerationError) throw error;
    throw new ModerationError(input.stage, true);
  }
}
