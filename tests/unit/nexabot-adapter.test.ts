import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { getModelRegistryEntry } from "@/modules/generation/model-registry";

const execFile = promisify(execFileCallback);

const mockConfigState = vi.hoisted(() => ({ enabled: true }));

vi.mock("@/modules/generation/providers/config-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/generation/providers/config-store")>();
  return {
    ...actual,
    getEffectiveProviderConfig: vi.fn(async () => ({
      provider: "nexabot" as const,
      enabled: mockConfigState.enabled,
      billingMode: "credit_pool" as const,
      region: "global",
      endpointConfig: { nexabotPlanMode: "credits" as const },
      maxJobMicroUsd: 5_000_000,
      dailyBudgetMicroUsd: 50_000_000,
      monthlyBudgetMicroUsd: 500_000_000,
      lastHealthStatus: "CONNECTED",
      lastHealthCheckedAt: new Date(),
      lastHealthError: null,
      updatedAt: new Date(),
    })),
  };
});

vi.mock("@/modules/generation/providers/key-pool", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/generation/providers/key-pool")>();
  return {
    ...actual,
    hasConfiguredProviderCredential: vi.fn(async () => true),
    getDecryptedProviderCredentialById: vi.fn(async () => ({
      keyId: "key-nexabot-1",
      secret: "nxb_test_key_0123456789abcdef",
      credentialType: "api_key" as const,
      metadata: {},
    })),
    executeWithProviderKey: vi.fn(
      async <T>(
        _db: Database,
        _provider: string,
        executor: (ctx: {
          keyId: string | null;
          secret: string;
          credentialType: "api_key";
          metadata: Record<string, never>;
        }) => Promise<T>,
      ) => {
        const result = await executor({
          keyId: "key-nexabot-1",
          secret: "nxb_test_key_0123456789abcdef",
          credentialType: "api_key",
          metadata: {},
        });
        return { result, keyId: "key-nexabot-1" };
      },
    ),
  };
});

import {
  completeNexabotLlm,
  nexabotMediaAdapter,
  testNexabotConnection,
} from "@/modules/generation/providers/nexabot";

const fakeDb = {} as Database;
const tempDirs: string[] = [];

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), "kisalora-nexabot-test-"));
  tempDirs.push(dir);
  return dir;
}

async function createSamplePng(dir: string, name: string): Promise<string> {
  const filePath = join(dir, name);
  const buf = await sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 24, g: 44, b: 37 } },
  })
    .png()
    .toBuffer();
  await writeFile(filePath, buf);
  return filePath;
}

async function createSampleAudio(dir: string, format: "wav" | "ogg"): Promise<Buffer> {
  const filePath = join(dir, `tone.${format}`);
  const codec = format === "wav" ? "pcm_s16le" : "libvorbis";
  await execFile("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=0.4",
    "-c:a",
    codec,
    filePath,
  ]);
  return readFile(filePath);
}

afterEach(async () => {
  mockConfigState.enabled = true;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("NexaBot adapter (nexabot.ts)", () => {
  it("submits NexaVids 2.0 video across T2V, I2V+end_image, and R2V modes and polls/downloads with cross-origin x-api-key stripping", async () => {
    const dir = await makeTempDir();
    const refA = await createSamplePng(dir, "start.png");
    const refB = await createSamplePng(dir, "end.png");
    const vidRef = join(dir, "ref.mp4");
    await writeFile(vidRef, Buffer.from("00000018667479706d703432", "hex"));

    const capturedRequests: Array<{ url: string; method: string; headers: Record<string, string>; body?: unknown }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const hdrs = Object.fromEntries(new Headers(init?.headers).entries());
      const parsedBody = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      capturedRequests.push({ url, method: init?.method ?? "GET", headers: hdrs, body: parsedBody });

      if (url.endsWith("/api/v1/premium") && init?.method === "POST") {
        return new Response(JSON.stringify({ ok: true, job_id: "prem_job_123" }), { status: 200 });
      }
      if (url.endsWith("/api/v1/premium/prem_job_123")) {
        return new Response(
          JSON.stringify({
            ok: true,
            job: { id: "prem_job_123", status: "done", download_url: "/api/v1/premium/prem_job_123/download" },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/v1/premium/prem_job_123/download")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://storage.supabase.co/nexabot/out.mp4" },
        });
      }
      if (url === "https://storage.supabase.co/nexabot/out.mp4") {
        return new Response(Buffer.from("FAKE_MP4_PAYLOAD"), {
          status: 200,
          headers: { "content-type": "video/mp4" },
        });
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    // 1. T2V (no refs)
    const t2vRes = await nexabotMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-t2v-1",
        modelCode: "video-nexabot-muse2",
        parameters: { prompt: "Emerald canopy at dawn", durationSeconds: 15, aspectRatio: "16:9" },
        references: [],
        endReference: null,
        audioReference: null,
        videoReference: null,
      },
      join(dir, "unused.mp4"),
    );
    expect(t2vRes).toMatchObject({ kind: "async_submitted", operation: "nexabot_premium_video", requestId: "prem_job_123" });
    expect(capturedRequests[0]?.headers["x-api-key"]).toBe("nxb_test_key_0123456789abcdef");
    expect(capturedRequests[0]?.body).toMatchObject({
      model: "nexavids",
      mode: "t2v",
      duration_sec: 15,
      aspect_ratio: "16:9",
    });

    // 2. I2V with start + end_image
    await nexabotMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-i2v-1",
        modelCode: "video-nexabot-muse2",
        parameters: { prompt: "Smooth morph between frames", durationSeconds: 10 },
        references: [{ path: refA, mime: "image/png" }],
        endReference: { path: refB, mime: "image/png" },
        audioReference: null,
        videoReference: null,
      },
      join(dir, "unused2.mp4"),
    );
    const i2vBody = capturedRequests[1]?.body as Record<string, unknown>;
    expect(i2vBody.mode).toBe("i2v");
    expect(typeof i2vBody.image).toBe("string");
    expect(typeof i2vBody.end_image).toBe("string");

    // 3. R2V with video reference
    await nexabotMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-r2v-1",
        modelCode: "video-nexabot-muse2",
        parameters: { prompt: "Keep motion from reference clip", durationSeconds: 8 },
        references: [{ path: refA, mime: "image/png" }],
        endReference: null,
        audioReference: null,
        videoReference: { path: vidRef, mime: "video/mp4" },
      },
      join(dir, "unused3.mp4"),
    );
    const r2vBody = capturedRequests[2]?.body as Record<string, unknown>;
    expect(r2vBody.mode).toBe("r2v");
    expect(Array.isArray(r2vBody.reference_videos)).toBe(true);
    expect(Array.isArray(r2vBody.images)).toBe(true);

    // 3b. Extend mode with single previous_video
    await nexabotMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-extend-1",
        modelCode: "video-nexabot-muse2",
        parameters: { prompt: "Continue camera push smoothly", durationSeconds: 6, videoInputMode: "start_frame" },
        references: [],
        endReference: null,
        audioReference: null,
        videoReference: { path: vidRef, mime: "video/mp4", role: "extend" },
      },
      join(dir, "unused4.mp4"),
    );
    const extendBody = capturedRequests[3]?.body as Record<string, unknown>;
    expect(extendBody.mode).toBe("extend");
    expect(typeof extendBody.previous_video).toBe("string");

    // 4. Poll + download across redirect strips x-api-key before hitting supabase.co!
    const downloadedPath = join(dir, "downloaded.mp4");
    const muse2 = getModelRegistryEntry("video-nexabot-muse2")!;
    const pollRes = await nexabotMediaAdapter.waitForAsyncResult!(
      fakeDb,
      "nexabot_premium_video",
      "prem_job_123",
      {
        modelCode: muse2.code,
        capabilities: muse2.capabilities,
        keyId: "key-nexabot-1",
        directOutputPath: downloadedPath,
      },
    );
    expect(pollRes).toMatchObject({ kind: "direct_file" });
    expect((await readFile(downloadedPath)).toString()).toBe("FAKE_MP4_PAYLOAD");

    const sameOriginDownload = capturedRequests.find((r) => r.url.endsWith("/api/v1/premium/prem_job_123/download"));
    const crossOriginDownload = capturedRequests.find((r) => r.url === "https://storage.supabase.co/nexabot/out.mp4");
    expect(sameOriginDownload?.headers["x-api-key"]).toBe("nxb_test_key_0123456789abcdef");
    expect(crossOriginDownload?.headers["x-api-key"]).toBeUndefined();
  });

  it("submits NexaVids Image, Omni Flash SFV/I2V, and NexaBot Music correctly", async () => {
    const dir = await makeTempDir();
    const refA = await createSamplePng(dir, "a.png");
    const refB = await createSamplePng(dir, "b.png");
    const bodies: Array<{ url: string; body: Record<string, unknown> }> = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        bodies.push({ url, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
        return new Response(JSON.stringify({ ok: true, job_id: "job_multi_1" }), { status: 200 });
      }),
    );

    // Image with ref
    await nexabotMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-img-1",
        modelCode: "image-nexabot-muse2",
        parameters: { prompt: "Ancient lantern courtyard", aspectRatio: "4:3" },
        references: [{ path: refA, mime: "image/png" }],
        endReference: null,
        audioReference: null,
        videoReference: null,
      },
      join(dir, "img.png"),
    );
    expect(bodies[0]?.url).toContain("/api/v1/premium");
    expect(bodies[0]?.body).toMatchObject({ model: "nexavids", mode: "img", aspect_ratio: "4:3" });

    // Omni Flash SFV (1 image) portrait 9:16 + 1080p
    await nexabotMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-omni-1",
        modelCode: "video-nexabot-omni",
        parameters: { prompt: "Wind blows through cloak", aspectRatio: "9:16", resolution: "1080p", durationSeconds: 10 },
        references: [{ path: refA, mime: "image/png" }],
        endReference: null,
        audioReference: null,
        videoReference: null,
      },
      join(dir, "omni1.mp4"),
    );
    expect(bodies[1]?.url).toContain("/api/v1/api");
    expect(bodies[1]?.body).toMatchObject({ model: "omni_flash", mode: "sfv", ratio: 2, resolution: 1080, duration: 10 });

    // Omni Flash I2V (2 images)
    await nexabotMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-omni-2",
        modelCode: "video-nexabot-omni",
        parameters: { prompt: "Character turns toward gate", aspectRatio: "16:9", durationSeconds: 5 },
        references: [
          { path: refA, mime: "image/png" },
          { path: refB, mime: "image/png" },
        ],
        endReference: null,
        audioReference: null,
        videoReference: null,
      },
      join(dir, "omni2.mp4"),
    );
    expect(bodies[2]?.body).toMatchObject({ model: "omni_flash", mode: "i2v", ratio: 1, resolution: 720, duration: 5 });

    // Music
    await nexabotMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-music-1",
        modelCode: "audio-nexabot-music",
        parameters: { prompt: "Peaceful gamelan orchestral theme" },
        references: [],
        endReference: null,
        audioReference: null,
        videoReference: null,
      },
      join(dir, "music.mp3"),
    );
    expect(bodies[3]?.url).toContain("/api/v1/api");
    expect(bodies[3]?.body).toMatchObject({ mode: "music", prompt: "Peaceful gamelan orchestral theme" });
  });

  it("transcodes sync NexaBot Voice (WAV) and Sound Effect (OGG) outputs to MP3 via ffmpeg", async () => {
    const dir = await makeTempDir();
    const wavBytes = await createSampleAudio(dir, "wav");
    const oggBytes = await createSampleAudio(dir, "ogg");

    const voiceBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/v1/voices")) {
          return new Response(JSON.stringify({ ok: true, voices: [{ voice_id: "v_id_1", name: "Nadia" }] }), { status: 200 });
        }
        if (url.endsWith("/api/v1/voice")) {
          voiceBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
          return new Response(JSON.stringify({ ok: true, url: "https://storage.supabase.co/nexabot/voice.wav" }), { status: 200 });
        }
        if (url === "https://storage.supabase.co/nexabot/voice.wav") {
          return new Response(new Uint8Array(wavBytes), { status: 200, headers: { "content-type": "audio/wav" } });
        }
        if (url.endsWith("/api/v1/sound-effect")) {
          return new Response(
            JSON.stringify({ ok: true, clips: [{ url: "https://storage.supabase.co/nexabot/sfx.ogg" }] }),
            { status: 200 },
          );
        }
        if (url === "https://storage.supabase.co/nexabot/sfx.ogg") {
          return new Response(new Uint8Array(oggBytes), { status: 200, headers: { "content-type": "audio/ogg" } });
        }
        return new Response("not found", { status: 404 });
      }),
    );

    const voiceOut = join(dir, "voice-out.mp3");
    const voiceRes = await nexabotMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-voice-1",
        modelCode: "voice-nexabot",
        parameters: { prompt: "Selamat datang di Kisalora.", voiceProfileCode: "default" },
        references: [],
        endReference: null,
        audioReference: null,
        videoReference: null,
      },
      voiceOut,
    );
    expect(voiceRes).toMatchObject({ kind: "direct_file" });
    expect(voiceBodies[0]).toMatchObject({ voice_id: "v_id_1", model: "eleven_v4" });

    // Curated voice names (e.g. "Rachel") must resolve to their real ElevenLabs voice_id instead of raw name
    const curatedVoiceOut = join(dir, "voice-rachel.mp3");
    await nexabotMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-voice-2",
        modelCode: "voice-nexabot",
        parameters: { text: "Hello from Rachel.", voiceProfileCode: "Rachel" },
        references: [],
        endReference: null,
        audioReference: null,
        videoReference: null,
      },
      curatedVoiceOut,
    );
    expect(voiceBodies[1]).toMatchObject({ voice_id: "21m00Tcm4TlvDq8ikWAM", model: "eleven_v4" });
    const { stdout: voiceProbe } = await execFile("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_name",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      voiceOut,
    ]);
    expect(voiceProbe.trim()).toBe("mp3");

    const sfxOut = join(dir, "sfx-out.mp3");
    const sfxRes = await nexabotMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-sfx-1",
        modelCode: "audio-nexabot-sfx",
        parameters: { prompt: "Rain on bamboo roof" },
        references: [],
        endReference: null,
        audioReference: null,
        videoReference: null,
      },
      sfxOut,
    );
    expect(sfxRes).toMatchObject({ kind: "direct_file" });
    const { stdout: sfxProbe } = await execFile("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_name",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      sfxOut,
    ]);
    expect(sfxProbe.trim()).toBe("mp3");
  });

  it("handles completeNexabotLlm, testNexabotConnection credit parsing, and disabled-provider 503 rejection", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/api/v1/chat")) {
          return new Response(JSON.stringify({ ok: true, reply: '{"shots":[]}', model: "nexa-llm" }), { status: 200 });
        }
        if (url.endsWith("/api/v1/api/credit")) {
          return new Response(
            JSON.stringify({
              ok: true,
              credit: 12.5,
              muse_unlimited: { active: true, until: 1798966817338 },
              muse_api_unlimited: { active: true, parallel: 3 },
              premium_credit: { balance: 25.0, active: true },
            }),
            { status: 200 },
          );
        }
        return new Response("not found", { status: 404 });
      }),
    );

    const llmRes = await completeNexabotLlm(fakeDb, {
      modelCode: "llm-nexabot-chat",
      endpoint: getModelRegistryEntry("llm-nexabot-chat")!.endpoint,
      messages: [
        { role: "system", content: "Return valid JSON only." },
        { role: "user", content: "Create a scene" },
      ],
      jsonMode: true,
    });
    expect(llmRes).toEqual({ text: '{"shots":[]}', provider: "nexabot", model: "nexa-llm" });

    const conn = await testNexabotConnection(fakeDb);
    expect(conn.ok).toBe(true);
    expect(conn.status).toBe("CONNECTED");
    expect(conn.creditSummary?.tierLabel).toBe("Muse API Unlimited (3p)");
    expect(conn.creditSummary?.metadataPatch).toMatchObject({
      nexabotRegularCredit: 12.5,
      nexabotPremiumCredit: 25,
      nexabotMuseApiUnlimitedActive: true,
      nexabotMuseApiParallel: 3,
    });

    // Disabled provider fails fast with 503 PROVIDER_DISABLED
    mockConfigState.enabled = false;
    await expect(
      completeNexabotLlm(fakeDb, {
        modelCode: "llm-nexabot-chat",
        endpoint: "nexabot/nexa-llm",
        messages: [{ role: "user", content: "Hi" }],
      }),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    await expect(
      nexabotMediaAdapter.submitOrExecute(
        fakeDb,
        {
          jobId: "job-disabled-1",
          modelCode: "video-nexabot-muse2",
          parameters: { prompt: "Blocked" },
          references: [],
          endReference: null,
          audioReference: null,
          videoReference: null,
        },
        "/tmp/unused.mp4",
      ),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });
  });
});
