import "server-only";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import busboy from "busboy";
import sharp from "sharp";
import { ApiError } from "@/lib/http";

export const maxImageBytes = 15_000_000;
const multipartAllowance = 65_536;

function invalidImage() {
  return new ApiError(415, "INVALID_IMAGE", "errors.invalidImage");
}

function tooLarge() {
  return new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.payloadTooLarge");
}

export function imageReservationSize(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data;")) {
    throw invalidImage();
  }
  const length = Number(request.headers.get("content-length") ?? maxImageBytes + multipartAllowance);
  if (!Number.isSafeInteger(length) || length <= 0) throw invalidImage();
  if (length > maxImageBytes + multipartAllowance) throw tooLarge();
  return Math.min(length, maxImageBytes);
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

async function decodeImage(path: string) {
  const image = sharp(path, { limitInputPixels: 16_000_000, failOn: "warning" });
  try {
    const { format, width, height, pages } = await image.metadata();
    if (!width || !height || (pages ?? 1) !== 1 || (format !== "jpeg" && format !== "png" && format !== "webp")) {
      throw invalidImage();
    }
    await image.stats();
    return { width, height, mime: `image/${format}` };
  } catch {
    throw invalidImage();
  }
}

export async function receiveImage(request: Request, path: string, reserved: number) {
  if (!request.body) throw invalidImage();
  let parser: ReturnType<typeof busboy>;
  try {
    parser = busboy({
      headers: { "content-type": request.headers.get("content-type") ?? "" },
      limits: { files: 1, fields: 0, parts: 2, fileSize: reserved + 1 },
    });
  } catch {
    throw invalidImage();
  }
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(120_000)]);
  const hash = createHash("sha256");
  let bytes = 0;
  let fileName = "";
  let problem: unknown;
  let write: Promise<void> | undefined;

  parser.on("file", (field, stream, info) => {
    if (field !== "file") {
      problem = invalidImage();
      stream.resume();
      return;
    }
    fileName = info.filename;
    stream.on("limit", () => { problem = tooLarge(); });
    const digest = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > reserved) {
          callback(tooLarge());
          return;
        }
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    write = pipeline(stream, digest, createWriteStream(path, { flags: "wx", mode: 0o640 }), { signal })
      .catch((error: unknown) => {
        problem ??= error;
        parser.destroy(error instanceof Error ? error : invalidImage());
      });
  });
  parser.on("partsLimit", () => { problem ??= invalidImage(); });
  parser.on("filesLimit", () => { problem ??= invalidImage(); });
  parser.on("fieldsLimit", () => { problem ??= invalidImage(); });

  try {
    await pipeline(Readable.from(requestChunks(request.body, reserved + multipartAllowance)), parser, { signal });
  } catch (error) {
    problem ??= error instanceof ApiError ? error : invalidImage();
  } finally {
    await write;
  }
  if (problem) throw problem;
  if (!write || !bytes) throw invalidImage();

  const originalName = Array.from(fileName.toWellFormed().normalize()).slice(0, 180).map((char) => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127 || char === "/" || char === "\\" ? "_" : char;
  }).join("").trim() || "image";
  return { ...await decodeImage(path), originalName, bytes, sha256: hash.digest("hex") };
}
