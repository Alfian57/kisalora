import { execFile as execFileCallback } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http";
import { imageReservationSize, maxImageBytes, receiveImage } from "@/modules/asset/receive-image";
import { maxAudioBytes, maxVideoBytes, mediaReservationSize, receiveMedia } from "@/modules/asset/receive-media";

const execFile = promisify(execFileCallback);
const defaultBoundary = "----KisaloraTestBoundary7f3c";

function sha256(data: Buffer) {
  return createHash("sha256").update(data).digest("hex");
}

function buildMultipartBody(options: {
  data: Buffer;
  filename?: string;
  contentType?: string;
  field?: string;
  boundary?: string;
  extraField?: { name: string; value: string };
}) {
  const boundary = options.boundary ?? defaultBoundary;
  const field = options.field ?? "file";
  const filename = options.filename ?? "upload.bin";
  const contentType = options.contentType ?? "application/octet-stream";
  const parts: Buffer[] = [];
  if (options.extraField) {
    parts.push(Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${options.extraField.name}"\r\n\r\n` +
      `${options.extraField.value}\r\n`,
    ));
  }
  parts.push(Buffer.from(
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="${field}"; filename="${filename}"\r\n` +
    `Content-Type: ${contentType}\r\n\r\n`,
  ));
  parts.push(options.data);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return Buffer.concat(parts);
}

function makeUploadRequest(options: {
  data: Buffer;
  filename?: string;
  contentType?: string;
  field?: string;
  boundary?: string;
  headerContentType?: string | null;
  contentLength?: string | null;
  extraField?: { name: string; value: string };
}) {
  const boundary = options.boundary ?? defaultBoundary;
  const body = buildMultipartBody({ ...options, boundary });
  const headers = new Headers();
  if (options.headerContentType !== null) {
    headers.set("content-type", options.headerContentType ?? `multipart/form-data; boundary=${boundary}`);
  }
  if (options.contentLength === undefined) {
    headers.set("content-length", String(body.byteLength));
  } else if (options.contentLength !== null) {
    headers.set("content-length", options.contentLength);
  }
  return new Request("http://localhost/api/v1/assets/upload", {
    method: "POST",
    headers,
    body,
  });
}

async function expectApiError(action: Promise<unknown> | (() => unknown), status: number, code?: string) {
  let caught: unknown;
  try {
    await (typeof action === "function" ? action() : action);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ApiError);
  const apiError = caught as ApiError;
  expect(apiError.status).toBe(status);
  if (code) expect(apiError.code).toBe(code);
  return apiError;
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>) {
  const dir = await mkdtemp(join(tmpdir(), "kisalora-upload-guard-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

let fixturesDir: string;
const fixtures: {
  png: Buffer;
  jpeg: Buffer;
  webp: Buffer;
  animatedWebp: Buffer;
  animatedGif: Buffer;
  wav: Buffer;
  mp3: Buffer;
  mp4VideoOnly: Buffer;
  threeGp: Buffer;
  avi: Buffer;
  mkv: Buffer;
  subtitledMp4: Buffer;
} = {} as never;

async function runFfmpeg(args: string[]) {
  await execFile("ffmpeg", ["-v", "error", "-y", ...args], { timeout: 10_000 });
}

beforeAll(async () => {
  fixturesDir = await mkdtemp(join(tmpdir(), "kisalora-upload-fixtures-"));
  const baseImage = sharp({
    create: { width: 12, height: 8, channels: 4, background: { r: 24, g: 82, b: 54, alpha: 1 } },
  });
  const wavPath = join(fixturesDir, "valid.wav");
  const mp3Path = join(fixturesDir, "valid.mp3");
  const mp4Path = join(fixturesDir, "valid.mp4");
  const threeGpPath = join(fixturesDir, "sample.3gp");
  const aviPath = join(fixturesDir, "sample.avi");
  const mkvPath = join(fixturesDir, "sample.mkv");
  const animWebpPath = join(fixturesDir, "anim.webp");
  const animGifPath = join(fixturesDir, "anim.gif");
  const srtPath = join(fixturesDir, "sub.srt");
  const subtitledMp4Path = join(fixturesDir, "subtitled.mp4");

  await Promise.all([
    baseImage.clone().png().toBuffer().then((buf) => { fixtures.png = buf; }),
    baseImage.clone().jpeg({ quality: 90 }).toBuffer().then((buf) => { fixtures.jpeg = buf; }),
    baseImage.clone().webp({ quality: 90 }).toBuffer().then((buf) => { fixtures.webp = buf; }),
    runFfmpeg(["-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono", "-t", "0.2", "-c:a", "pcm_s16le", wavPath]),
    runFfmpeg(["-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono", "-t", "0.2", "-c:a", "libmp3lame", "-b:a", "32k", mp3Path]),
    runFfmpeg([
      "-f", "lavfi", "-i", "color=c=black:s=64x64:d=0.2",
      "-r", "10", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
      "-movflags", "+faststart", mp4Path,
    ]),
    runFfmpeg([
      "-f", "lavfi", "-i", "color=c=black:s=64x64:d=0.2",
      "-r", "10", "-c:v", "mpeg4", "-f", "3gp", threeGpPath,
    ]),
    runFfmpeg([
      "-f", "lavfi", "-i", "color=c=black:s=64x64:d=0.2",
      "-r", "10", "-c:v", "mpeg4", "-f", "avi", aviPath,
    ]),
    runFfmpeg([
      "-f", "lavfi", "-i", "color=c=black:s=64x64:d=0.2",
      "-r", "10", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
      "-f", "matroska", mkvPath,
    ]),
    runFfmpeg([
      "-f", "lavfi", "-i", "color=c=red:s=8x8:d=0.1",
      "-f", "lavfi", "-i", "color=c=blue:s=8x8:d=0.1",
      "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0",
      "-r", "10", "-c:v", "libwebp_anim", "-loop", "0", animWebpPath,
    ]),
    runFfmpeg([
      "-f", "lavfi", "-i", "color=c=red:s=8x8:d=0.1",
      "-f", "lavfi", "-i", "color=c=blue:s=8x8:d=0.1",
      "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0",
      "-r", "10", "-loop", "0", animGifPath,
    ]),
    writeFile(srtPath, "1\n00:00:00,000 --> 00:00:00,200\nhello\n"),
  ]);

  await runFfmpeg(["-i", mp4Path, "-i", srtPath, "-c:v", "copy", "-c:s", "mov_text", subtitledMp4Path]);

  const [wav, mp3, mp4VideoOnly, threeGp, avi, mkv, animatedWebp, animatedGif, subtitledMp4] = await Promise.all([
    readFile(wavPath),
    readFile(mp3Path),
    readFile(mp4Path),
    readFile(threeGpPath),
    readFile(aviPath),
    readFile(mkvPath),
    readFile(animWebpPath),
    readFile(animGifPath),
    readFile(subtitledMp4Path),
  ]);
  Object.assign(fixtures, { wav, mp3, mp4VideoOnly, threeGp, avi, mkv, animatedWebp, animatedGif, subtitledMp4 });
});

afterAll(async () => {
  if (fixturesDir) {
    await rm(fixturesDir, { recursive: true, force: true });
  }
});

describe("receive-image upload guards", () => {
  it("accepts valid PNG, JPEG, and WebP buffers with accurate metadata", async () => {
    const cases = [
      { buffer: fixtures.png, filename: "hero.png", contentType: "image/png", mime: "image/png" },
      { buffer: fixtures.jpeg, filename: "hero.jpg", contentType: "image/jpeg", mime: "image/jpeg" },
      { buffer: fixtures.webp, filename: "hero.webp", contentType: "image/webp", mime: "image/webp" },
    ];
    await withTempDir(async (dir) => {
      for (const item of cases) {
        const dest = join(dir, item.filename);
        const request = makeUploadRequest({
          data: item.buffer,
          filename: item.filename,
          contentType: item.contentType,
        });
        const reserved = imageReservationSize(request);
        const result = await receiveImage(request, dest, reserved);
        expect(result).toEqual({
          width: 12,
          height: 8,
          mime: item.mime,
          originalName: item.filename,
          bytes: item.buffer.byteLength,
          sha256: sha256(item.buffer),
        });
      }
    });
  });

  it("rejects SVG, HTML, and XML masquerading as image/png with ApiError 415", async () => {
    const payloads = [
      { name: "fake-svg.png", body: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' },
      { name: "fake-html.png", body: "<!doctype html><html><body>hi</body></html>" },
      { name: "fake-xml.png", body: '<?xml version="1.0"?><root><img src="x"/></root>' },
    ];
    await withTempDir(async (dir) => {
      for (const payload of payloads) {
        const dest = join(dir, payload.name);
        const request = makeUploadRequest({
          data: Buffer.from(payload.body),
          filename: payload.name,
          contentType: "image/png",
        });
        await expectApiError(receiveImage(request, dest, 10_000), 415, "INVALID_IMAGE");
      }
    });
  });

  it("rejects corrupt or truncated image bytes with ApiError 415", async () => {
    await withTempDir(async (dir) => {
      const truncatedPng = fixtures.png.subarray(0, Math.floor(fixtures.png.byteLength / 2));
      const randomBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xde, 0xad, 0xbe, 0xef]);

      await expectApiError(
        receiveImage(
          makeUploadRequest({ data: truncatedPng, filename: "trunc.png", contentType: "image/png" }),
          join(dir, "trunc.png"),
          10_000,
        ),
        415,
        "INVALID_IMAGE",
      );
      await expectApiError(
        receiveImage(
          makeUploadRequest({ data: randomBytes, filename: "corrupt.png", contentType: "image/png" }),
          join(dir, "corrupt.png"),
          10_000,
        ),
        415,
        "INVALID_IMAGE",
      );
    });
  });

  it("rejects animated WebP and GIF images with ApiError 415", async () => {
    const webpMeta = await sharp(fixtures.animatedWebp, { animated: true }).metadata();
    const gifMeta = await sharp(fixtures.animatedGif, { animated: true }).metadata();
    expect(webpMeta.pages ?? 1).toBeGreaterThan(1);
    expect(gifMeta.pages ?? 1).toBeGreaterThan(1);

    await withTempDir(async (dir) => {
      await expectApiError(
        receiveImage(
          makeUploadRequest({ data: fixtures.animatedWebp, filename: "anim.webp", contentType: "image/webp" }),
          join(dir, "anim.webp"),
          50_000,
        ),
        415,
        "INVALID_IMAGE",
      );
      await expectApiError(
        receiveImage(
          makeUploadRequest({ data: fixtures.animatedGif, filename: "anim.gif", contentType: "image/gif" }),
          join(dir, "anim.gif"),
          50_000,
        ),
        415,
        "INVALID_IMAGE",
      );
    });
  });

  it("rejects oversized content-length and streams exceeding reserved bytes with ApiError 413", async () => {
    const oversizedHeader = new Request("http://localhost/api/v1/assets/upload", {
      method: "POST",
      headers: {
        "content-type": `multipart/form-data; boundary=${defaultBoundary}`,
        "content-length": String(maxImageBytes + 65_537),
      },
      body: Buffer.from("x"),
    });
    await expectApiError(() => imageReservationSize(oversizedHeader), 413, "PAYLOAD_TOO_LARGE");

    await withTempDir(async (dir) => {
      const request = makeUploadRequest({
        data: fixtures.png,
        filename: "too-big.png",
        contentType: "image/png",
      });
      await expectApiError(
        receiveImage(request, join(dir, "too-big.png"), Math.max(1, fixtures.png.byteLength - 10)),
        413,
        "PAYLOAD_TOO_LARGE",
      );
    });
  });

  it("rejects non-multipart Content-Type, missing boundary, wrong field, and leaves no file on pre-write rejections", async () => {
    for (const contentType of ["application/json", "image/png", "multipart/form-data"]) {
      const request = makeUploadRequest({
        data: fixtures.png,
        filename: "hero.png",
        contentType: "image/png",
        headerContentType: contentType,
      });
      await expectApiError(() => imageReservationSize(request), 415, "INVALID_IMAGE");
    }

    await withTempDir(async (dir) => {
      const missingBoundary = makeUploadRequest({
        data: fixtures.png,
        filename: "hero.png",
        contentType: "image/png",
        headerContentType: "multipart/form-data;",
      });
      await expectApiError(receiveImage(missingBoundary, join(dir, "no-boundary"), 10_000), 415, "INVALID_IMAGE");

      const wrongField = makeUploadRequest({
        data: fixtures.png,
        filename: "hero.png",
        contentType: "image/png",
        field: "avatar",
      });
      await expectApiError(receiveImage(wrongField, join(dir, "wrong-field"), 10_000), 415, "INVALID_IMAGE");

      const emptyBody = new Request("http://localhost/api/v1/assets/upload", {
        method: "POST",
        headers: { "content-type": `multipart/form-data; boundary=${defaultBoundary}` },
      });
      await expectApiError(receiveImage(emptyBody, join(dir, "empty-body"), 10_000), 415, "INVALID_IMAGE");

      // Note: caller (modules/asset/service.ts uploadImage) owns rm(paths.temporary) in finally for post-write failures.
      expect(await readdir(dir)).toEqual([]);

      const extraField = makeUploadRequest({
        data: fixtures.png,
        filename: "hero.png",
        contentType: "image/png",
        extraField: { name: "note", value: "unexpected" },
      });
      await expectApiError(receiveImage(extraField, join(dir, "extra-field"), 10_000), 415, "INVALID_IMAGE");
    });
  });
});

describe("receive-media upload guards", () => {
  it("validates reservation content-type and size bounds", async () => {
    const validHeaders = {
      "content-type": `multipart/form-data; boundary=${defaultBoundary}`,
      "content-length": "1024",
    };
    await expectApiError(
      () => mediaReservationSize(new Request("http://localhost/u", { method: "POST", headers: validHeaders }), "image"),
      415,
      "UNSUPPORTED_MEDIA",
    );
    await expectApiError(
      () => mediaReservationSize(
        new Request("http://localhost/u", { method: "POST", headers: { "content-type": "audio/wav", "content-length": "1024" } }),
        "audio",
      ),
      415,
      "UNSUPPORTED_MEDIA",
    );
    await expectApiError(
      () => mediaReservationSize(
        new Request("http://localhost/u", {
          method: "POST",
          headers: { ...validHeaders, "content-length": String(maxAudioBytes + 65_537) },
        }),
        "audio",
      ),
      413,
      "PAYLOAD_TOO_LARGE",
    );
    await expectApiError(
      () => mediaReservationSize(
        new Request("http://localhost/u", {
          method: "POST",
          headers: { ...validHeaders, "content-length": String(maxVideoBytes + 65_537) },
        }),
        "video",
      ),
      413,
      "PAYLOAD_TOO_LARGE",
    );
  });

  it("rejects corrupt random bytes as ApiError 415 for both audio and video (B-01 / B-09)", async () => {
    const garbage = Buffer.alloc(512, 0xab);
    await withTempDir(async (dir) => {
      await expectApiError(
        receiveMedia(
          makeUploadRequest({ data: garbage, filename: "noise.mp3", contentType: "audio/mpeg" }),
          join(dir, "noise.mp3"),
          10_000,
          "audio",
        ),
        415,
        "UNSUPPORTED_MEDIA",
      );
      await expectApiError(
        receiveMedia(
          makeUploadRequest({ data: garbage, filename: "noise.mp4", contentType: "video/mp4" }),
          join(dir, "noise.mp4"),
          10_000,
          "video",
        ),
        415,
        "UNSUPPORTED_MEDIA",
      );
    });
  });

  it("accepts valid short WAV and MP3 audio and MP4 video with accurate metadata", async () => {
    await withTempDir(async (dir) => {
      const wavResult = await receiveMedia(
        makeUploadRequest({ data: fixtures.wav, filename: "clip.wav", contentType: "audio/wav" }),
        join(dir, "clip.wav"),
        50_000,
        "audio",
      );
      expect(wavResult).toMatchObject({
        assetType: "audio",
        mime: "audio/wav",
        width: null,
        height: null,
        originalName: "clip.wav",
        bytes: fixtures.wav.byteLength,
        sha256: sha256(fixtures.wav),
      });
      expect(wavResult.durationMs).toBeGreaterThanOrEqual(100);

      const mp3Result = await receiveMedia(
        makeUploadRequest({ data: fixtures.mp3, filename: "clip.mp3", contentType: "audio/mpeg" }),
        join(dir, "clip.mp3"),
        50_000,
        "audio",
      );
      expect(mp3Result).toMatchObject({
        assetType: "audio",
        mime: "audio/mpeg",
        width: null,
        height: null,
        originalName: "clip.mp3",
        bytes: fixtures.mp3.byteLength,
        sha256: sha256(fixtures.mp3),
      });
      expect(mp3Result.durationMs).toBeGreaterThanOrEqual(100);

      const mp4Result = await receiveMedia(
        makeUploadRequest({ data: fixtures.mp4VideoOnly, filename: "clip.mp4", contentType: "video/mp4" }),
        join(dir, "clip.mp4"),
        50_000,
        "video",
      );
      expect(mp4Result).toMatchObject({
        assetType: "video",
        mime: "video/mp4",
        width: 64,
        height: 64,
        originalName: "clip.mp4",
        bytes: fixtures.mp4VideoOnly.byteLength,
        sha256: sha256(fixtures.mp4VideoOnly),
      });
      expect(mp4Result.durationMs).toBeGreaterThanOrEqual(100);
    });
  });

  it("rejects video with forbidden 3gp/3gp4 major_brand or avi container with ApiError 415", async () => {
    await withTempDir(async (dir) => {
      await expectApiError(
        receiveMedia(
          makeUploadRequest({ data: fixtures.threeGp, filename: "renamed.mp4", contentType: "video/mp4" }),
          join(dir, "renamed-3gp.mp4"),
          50_000,
          "video",
        ),
        415,
        "UNSUPPORTED_MEDIA",
      );
      await expectApiError(
        receiveMedia(
          makeUploadRequest({ data: fixtures.avi, filename: "renamed.mp4", contentType: "video/mp4" }),
          join(dir, "renamed-avi.mp4"),
          50_000,
          "video",
        ),
        415,
        "UNSUPPORTED_MEDIA",
      );
    });
  });

  it("rejects Matroska (MKV/H.264) container renamed as WebM with ApiError 415", async () => {
    await withTempDir(async (dir) => {
      await expectApiError(
        receiveMedia(
          makeUploadRequest({ data: fixtures.mkv, filename: "renamed.webm", contentType: "video/webm" }),
          join(dir, "renamed-mkv.webm"),
          50_000,
          "video",
        ),
        415,
        "UNSUPPORTED_MEDIA",
      );
    });
  });

  it("rejects audio uploaded with a video-only container, #EXTM3U playlist, or ffconcat file with ApiError 415", async () => {
    await withTempDir(async (dir) => {
      await expectApiError(
        receiveMedia(
          makeUploadRequest({ data: fixtures.mp4VideoOnly, filename: "fake.mp3", contentType: "audio/mpeg" }),
          join(dir, "video-as-audio.mp3"),
          50_000,
          "audio",
        ),
        415,
        "UNSUPPORTED_MEDIA",
      );
      await expectApiError(
        receiveMedia(
          makeUploadRequest({
            data: Buffer.from("#EXTM3U\n#EXTINF:1,evil\nfile:///etc/passwd\n"),
            filename: "list.mp3",
            contentType: "audio/mpeg",
          }),
          join(dir, "playlist.mp3"),
          10_000,
          "audio",
        ),
        415,
        "UNSUPPORTED_MEDIA",
      );
      await expectApiError(
        receiveMedia(
          makeUploadRequest({
            data: Buffer.from("ffconcat version 1.0\nfile '/etc/passwd'\n"),
            filename: "concat.wav",
            contentType: "audio/wav",
          }),
          join(dir, "concat.wav"),
          10_000,
          "audio",
        ),
        415,
        "UNSUPPORTED_MEDIA",
      );
    });
  });

  it("rejects video containing an extra subtitle stream with ApiError 415", async () => {
    await withTempDir(async (dir) => {
      await expectApiError(
        receiveMedia(
          makeUploadRequest({ data: fixtures.subtitledMp4, filename: "subtitled.mp4", contentType: "video/mp4" }),
          join(dir, "subtitled.mp4"),
          50_000,
          "video",
        ),
        415,
        "UNSUPPORTED_MEDIA",
      );
    });
  });
});
