import "server-only";
import { createHash } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { createWriteStream } from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import busboy from "busboy";
import { ApiError } from "@/lib/http";
import type { StoredAssetType } from "./storage";

const execFile = promisify(execFileCallback);
const multipartAllowance = 65_536;
export const maxAudioBytes = 25_000_000;
export const maxVideoBytes = 100_000_000;

function unsupported() {
  return new ApiError(415, "UNSUPPORTED_MEDIA", "errors.invalidImage");
}

function tooLarge() {
  return new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.payloadTooLarge");
}

export function mediaReservationSize(request: Request, type: StoredAssetType) {
  if (type === "image" || !request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data;")) {
    throw unsupported();
  }
  const maximum = type === "audio" ? maxAudioBytes : maxVideoBytes;
  const length = Number(request.headers.get("content-length") ?? maximum + multipartAllowance);
  if (!Number.isSafeInteger(length) || length <= 0) throw unsupported();
  if (length > maximum + multipartAllowance) throw tooLarge();
  return Math.min(length, maximum);
}

async function* requestChunks(body: ReadableStream<Uint8Array>, maximum: number) {
  const reader = body.getReader();
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      bytes += value.byteLength;
      if (bytes > maximum) throw tooLarge();
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function safeName(name: string) {
  return Array.from(name.toWellFormed().normalize()).slice(0, 180).map((char) => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127 || char === "/" || char === "\\" ? "_" : char;
  }).join("").trim() || "media";
}

async function probeMedia(path: string, type: "audio" | "video") {
  const { stdout } = await execFile("ffprobe", ["-v", "error", "-protocol_whitelist", "file,pipe", "-show_entries", "format=format_name,duration:stream=codec_type,codec_name,width,height", "-of", "json", path], {
    timeout: 20_000, maxBuffer: 256_000,
  });
  const result = JSON.parse(stdout) as {
    format?: { format_name?: string; duration?: string };
    streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number }>;
  };
  const durationMs = Math.round(Number(result.format?.duration) * 1000);
  if (!Number.isSafeInteger(durationMs) || durationMs < 100 || durationMs > 30 * 60_000) throw unsupported();
  const formats = result.format?.format_name?.split(",") ?? [];
  const streams = result.streams ?? [];
  if (type === "audio") {
    const audio = streams.find((stream) => stream.codec_type === "audio");
    if (!audio || !(audio.codec_name === "mp3" || audio.codec_name === "aac" || audio.codec_name === "alac"
      || audio.codec_name?.startsWith("pcm_"))) throw unsupported();
    const mime = audio.codec_name === "mp3" ? "audio/mpeg"
      : audio.codec_name.startsWith("pcm_") ? "audio/wav"
        : formats.includes("mov") || formats.includes("m4a") ? "audio/mp4" : "audio/aac";
    return { assetType: "audio" as const, mime, durationMs, width: null, height: null };
  }
  const video = streams.find((stream) => stream.codec_type === "video");
  const mp4 = formats.includes("mp4") || formats.includes("mov");
  const webm = formats.includes("webm");
  const allowedVideo = video?.codec_name && ["h264", "hevc", "mpeg4", "vp9", "av1"].includes(video.codec_name);
  if (!video?.width || !video.height || !allowedVideo || (!mp4 && !webm)
    || video.width * video.height > 16_000_000 || video.width > 4096 || video.height > 4096) throw unsupported();
  return { assetType: "video" as const, mime: mp4 ? "video/mp4" : "video/webm", durationMs, width: video.width, height: video.height };
}

export async function receiveMedia(request: Request, path: string, reserved: number, type: "audio" | "video") {
  if (!request.body) throw unsupported();
  let parser: ReturnType<typeof busboy>;
  try {
    parser = busboy({
      headers: { "content-type": request.headers.get("content-type") ?? "" },
      limits: { files: 1, fields: 0, parts: 2, fileSize: reserved + 1 },
    });
  } catch {
    throw unsupported();
  }
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(120_000)]);
  const hash = createHash("sha256");
  let bytes = 0;
  let filename = "";
  let problem: unknown;
  let write: Promise<void> | undefined;
  parser.on("file", (field, stream, info) => {
    if (field !== "file") {
      problem = unsupported();
      stream.resume();
      return;
    }
    filename = info.filename;
    stream.on("limit", () => { problem = tooLarge(); });
    const digest = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > reserved) return callback(tooLarge());
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    write = pipeline(stream, digest, createWriteStream(path, { flags: "wx", mode: 0o640 }), { signal })
      .catch((error: unknown) => {
        problem ??= error;
        parser.destroy(error instanceof Error ? error : unsupported());
      });
  });
  parser.on("partsLimit", () => { problem ??= unsupported(); });
  parser.on("filesLimit", () => { problem ??= unsupported(); });
  parser.on("fieldsLimit", () => { problem ??= unsupported(); });
  try {
    await pipeline(Readable.from(requestChunks(request.body, reserved + multipartAllowance)), parser, { signal });
  } catch (error) {
    problem ??= error instanceof ApiError ? error : unsupported();
  } finally {
    await write;
  }
  if (problem) throw problem;
  if (!write || !bytes) throw unsupported();
  return {
    ...await probeMedia(path, type), originalName: safeName(filename), bytes, sha256: hash.digest("hex"),
  };
}
