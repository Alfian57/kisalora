import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";

vi.mock("@/modules/generation/providers/config-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/generation/providers/config-store")>();
  return {
    ...actual,
    getEffectiveProviderConfig: vi.fn(async (_db: Database, provider: "elevenlabs" | "vertex" | "alibaba" | "nexabot") => ({
      provider,
      enabled: true,
      billingMode: provider === "elevenlabs" || provider === "nexabot" ? "prepaid_credits" : "postpaid_metered",
      region: provider === "vertex" ? "global" : provider === "alibaba" ? "ap-southeast-1" : "global",
      endpointConfig:
        provider === "vertex"
          ? { authMode: "auto", projectId: "kisalora-test-proj", location: "global", videoLocation: "us-central1" }
          : provider === "alibaba"
            ? { region: "ap-southeast-1", endpointMode: "dashscope_intl" }
            : provider === "nexabot"
              ? { nexabotPlanMode: "credits" }
              : { dataResidency: "global", webhookEnabled: true },
      maxJobMicroUsd: 5_000_000,
      dailyBudgetMicroUsd: 50_000_000,
      monthlyBudgetMicroUsd: 500_000_000,
      lastHealthStatus: "ok",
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
    executeWithProviderKey: vi.fn(
      async <T>(
        _db: Database,
        provider: "elevenlabs" | "vertex" | "alibaba" | "nexabot",
        executor: (ctx: {
          keyId: string | null;
          secret: string;
          credentialType: "api_key";
          metadata: Record<string, never>;
        }) => Promise<T>,
      ) => {
        const result = await executor({
          keyId: `key-${provider}-1`,
          secret: `test-secret-${provider}`,
          credentialType: "api_key",
          metadata: {},
        });
        return { result, keyId: `key-${provider}-1` };
      },
    ),
  };
});

vi.mock("@/modules/generation/providers/vertex-auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/generation/providers/vertex-auth")>();
  return {
    ...actual,
    executeWithVertexAuth: vi.fn(
      async <T>(
        _db: Database,
        executor: (ctx: {
          accessToken: string;
          projectId: string;
          location: string;
          videoLocation: string;
          videoStorageUri: string | null;
          keyId: string | null;
          authSource: "db_pool";
        }) => Promise<T>,
      ) => {
        const result = await executor({
          accessToken: "ya29.mock-vertex-access-token",
          projectId: "kisalora-test-proj",
          location: "global",
          videoLocation: "us-central1",
          videoStorageUri: null,
          keyId: "key-vertex-1",
          authSource: "db_pool",
        });
        return { result, keyId: "key-vertex-1" };
      },
    ),
  };
});

import { alibabaMediaAdapter, completeAlibabaLlm } from "@/modules/generation/providers/alibaba";
import { elevenLabsMediaAdapter } from "@/modules/generation/providers/elevenlabs";
import { nexabotMediaAdapter } from "@/modules/generation/providers/nexabot";
import { completeVertexLlm, vertexMediaAdapter } from "@/modules/generation/providers/vertex";

const fakeDb = {} as unknown as Database;
const tempDirs: string[] = [];

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), "kisalora-adapter-http-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("Alibaba Cloud Model Studio HTTP adapter contracts", () => {
  it("calls DashScope International compatible-mode chat completions for Qwen 3.8 Flash", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown>; auth: string | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        calls.push({
          url: String(input),
          body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
          auth: headers.get("Authorization"),
        });
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"title":"Harbor Dusk"}' } }],
            usage: { prompt_tokens: 120, completion_tokens: 45 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const res = await completeAlibabaLlm(fakeDb, {
      modelCode: "llm-qwen-flash",
      jsonMode: true,
      messages: [{ role: "user", content: "Generate scene JSON" }],
    });

    expect(res.provider).toBe("alibaba");
    expect(res.model).toBe("qwen3.8-flash");
    expect(res.text).toBe('{"title":"Harbor Dusk"}');
    expect(calls[0]!.url).toBe("https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions");
    expect(calls[0]!.auth).toBe("Bearer test-secret-alibaba");
    expect(calls[0]!.body.model).toBe("qwen3.8-flash");
  });

  it("sets prompt_extend: false on Z-Image Turbo and submits Wan 2.7 I2V with driving_audio and X-DashScope-Async", async () => {
    const dir = await makeTempDir();
    const imgPath = join(dir, "ref.png");
    const audPath = join(dir, "voice.mp3");
    const pngBuf = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 22, g: 82, b: 56 } },
    }).png().toBuffer();
    await writeFile(imgPath, pngBuf);
    await writeFile(audPath, Buffer.from("ID3mockmp3audio"));

    const captured: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        captured.push({ url, headers, body });

        if (url.includes("multimodal-generation")) {
          return new Response(
            JSON.stringify({
              output: { choices: [{ message: { content: [{ image: "https://dashscope-result-sgp.oss-ap-southeast-1.aliyuncs.com/out.png" }] } }] },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ output: { task_id: "dash-task-wan-001" } }), { status: 200 });
      }),
    );

    const imgOutcome = await alibabaMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-ali-img-1",
        modelCode: "image-draft",
        parameters: { prompt: "Emerald forest temple", aspectRatio: "16:9" },
        references: [],
        endReference: null,
        audioReference: null,
        videoReference: null,
      },
      join(dir, "unused.png"),
    );
    expect(imgOutcome).toMatchObject({ kind: "url" });
    expect(captured[0]!.body.model).toBe("z-image-turbo");
    expect((captured[0]!.body.parameters as Record<string, unknown>).prompt_extend).toBe(false);

    const vidOutcome = await alibabaMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-ali-vid-1",
        modelCode: "video-wan-standard",
        parameters: { prompt: "Hero speaks under lantern light", durationSeconds: 5, resolution: "720p" },
        references: [{ path: imgPath, mime: "image/png" }],
        endReference: null,
        audioReference: { path: audPath, mime: "audio/mpeg" },
        videoReference: null,
      },
      join(dir, "unused.mp4"),
    );
    expect(vidOutcome).toMatchObject({
      kind: "async_submitted",
      operation: "alibaba_video",
      requestId: "dash-task-wan-001",
    });
    expect(captured[1]!.url).toContain("/api/v1/services/aigc/video-generation/video-synthesis");
    expect(captured[1]!.headers.get("X-DashScope-Async")).toBe("enable");
    expect(captured[1]!.body.model).toBe("wan2.7-i2v");
    const mediaArr = ((captured[1]!.body.input as Record<string, unknown>).media ?? []) as Array<{ type: string }>;
    expect(mediaArr.map((m) => m.type)).toEqual(["first_frame", "driving_audio"]);
  });
});

describe("Google Vertex AI HTTP adapter contracts", () => {
  it("sends multimodal vision generateContent for Gemini 3.8 Flash and mask-edit for Nano Banana 3", async () => {
    const dir = await makeTempDir();
    const imgPath = join(dir, "source.png");
    const maskPath = join(dir, "mask.png");
    const outPath = join(dir, "out.png");
    const pngBuf = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 24, g: 78, b: 52 } },
    }).png().toBuffer();
    await writeFile(imgPath, pngBuf);
    await writeFile(maskPath, pngBuf);

    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        urls.push(url);
        if (url.includes("gemini-3.8-flash")) {
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: '{"score":94}' }] } }],
              usageMetadata: { promptTokenCount: 250, candidatesTokenCount: 20 },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ inlineData: { mimeType: "image/png", data: pngBuf.toString("base64") } }],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }),
    );

    const visionRes = await completeVertexLlm(fakeDb, {
      modelCode: "llm-gemini-flash",
      jsonMode: true,
      messages: [
        {
          role: "user",
          content: "Inspect continuity",
          images: [{ mimeType: "image/png", base64Data: pngBuf.toString("base64") }],
        },
      ],
    });
    expect(visionRes.provider).toBe("vertex");
    expect(visionRes.text).toBe('{"score":94}');
    expect(urls[0]).toBe(
      "https://aiplatform.googleapis.com/v1/projects/kisalora-test-proj/locations/global/publishers/google/models/gemini-3.8-flash:generateContent",
    );

    const editOutcome = await vertexMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-vertex-img-1",
        modelCode: "image-nano-banana-3",
        parameters: { prompt: "Remove modern lamp post", aspectRatio: "16:9", resolution: "2K" },
        references: [{ path: imgPath, mime: "image/png" }],
        endReference: null,
        audioReference: null,
        videoReference: null,
        maskReference: { path: maskPath, mime: "image/png" },
      },
      outPath,
    );
    expect(editOutcome).toMatchObject({ kind: "direct_file", keyId: "key-vertex-1" });
    expect((await readFile(outPath)).byteLength).toBe(pngBuf.byteLength);
    expect(urls[1]).toContain("/publishers/google/models/gemini-nano-banana-3:generateContent");
  });

  it("submits Veo 3.1 Lite via predictLongRunning on videoLocation us-central1", async () => {
    const dir = await makeTempDir();
    let capturedUrl = "";
    let capturedBody: Record<string, unknown> = {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrl = String(input);
        capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            name: "projects/kisalora-test-proj/locations/us-central1/publishers/google/models/veo-3.1-lite-generate-001/operations/op-123",
          }),
          { status: 200 },
        );
      }),
    );

    const outcome = await vertexMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-vertex-veo-1",
        modelCode: "video-preview-4s",
        parameters: { prompt: "Lantern boat glides through mist", durationSeconds: 4, resolution: "720p", generateAudio: false },
        references: [],
        endReference: null,
        audioReference: null,
        videoReference: null,
      },
      join(dir, "unused.mp4"),
    );

    expect(outcome).toMatchObject({
      kind: "async_submitted",
      operation: "vertex_veo",
    });
    expect(capturedUrl).toBe(
      "https://us-central1-aiplatform.googleapis.com/v1/projects/kisalora-test-proj/locations/us-central1/publishers/google/models/veo-3.1-lite-generate-001:predictLongRunning",
    );
    expect(capturedBody.parameters).toMatchObject({
      durationSeconds: 4,
      resolution: "720p",
      generateAudio: false,
    });
  });
});

describe("ElevenLabs Creator HTTP adapter contracts", () => {
  it("routes Voice Changer strictly to POST /v1/speech-to-speech/{voice_id} (never /v1/voice-changer/)", async () => {
    const dir = await makeTempDir();
    const audPath = join(dir, "input.mp3");
    const outPath = join(dir, "converted.mp3");
    await writeFile(audPath, Buffer.from("ID3sourcevoice"));

    let calledUrl = "";
    let calledKey = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calledUrl = String(input);
        calledKey = new Headers(init?.headers).get("xi-api-key") ?? "";
        return new Response(Buffer.from("ID3convertedvoiceoutput"), { status: 200 });
      }),
    );

    const outcome = await elevenLabsMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-el-vc-1",
        modelCode: "audio-voice-changer",
        parameters: { voiceProfileCode: "rachel", removeBackgroundNoise: true },
        references: [],
        endReference: null,
        audioReference: { path: audPath, mime: "audio/mpeg" },
        videoReference: null,
      },
      outPath,
    );

    expect(outcome).toMatchObject({ kind: "direct_file", keyId: "key-elevenlabs-1" });
    expect(calledKey).toBe("test-secret-elevenlabs");
    expect(calledUrl).toContain("https://api.elevenlabs.io/v1/speech-to-speech/");
    expect(calledUrl).not.toContain("/v1/voice-changer/");
    expect((await readFile(outPath)).toString("utf8")).toBe("ID3convertedvoiceoutput");
  });

  it("routes Music Stem Separation with requested stem_variation_id and extracts ZIP stems (BUG-005)", async () => {
    const dir = await makeTempDir();
    const audPath = join(dir, "song.mp3");
    const outPath = join(dir, "stems.mp3");
    await writeFile(audPath, Buffer.from("ID3songdata"));

    const buildStoreZip = (files: Array<{ name: string; data: Buffer }>) => {
      const locals: Buffer[] = [];
      const centrals: Buffer[] = [];
      let offset = 0;
      for (const f of files) {
        const nameBuf = Buffer.from(f.name, "utf8");
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt32LE(f.data.length, 18);
        local.writeUInt32LE(f.data.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        locals.push(local, nameBuf, f.data);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt32LE(f.data.length, 20);
        central.writeUInt32LE(f.data.length, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, nameBuf);
        offset += local.length + nameBuf.length + f.data.length;
      }
      const cBuf = Buffer.concat(centrals);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(files.length, 10);
      eocd.writeUInt16LE(files.length, 12);
      eocd.writeUInt32LE(cBuf.length, 12);
      eocd.writeUInt32LE(offset, 16);
      return Buffer.concat([...locals, cBuf, eocd]);
    };

    const zipPayload = buildStoreZip([
      { name: "vocals.mp3", data: Buffer.from("ID3vocals-track") },
      { name: "instrumental.mp3", data: Buffer.from("ID3inst-track") },
    ]);

    let calledUrl = "";
    let receivedVariation = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calledUrl = String(input);
        if (init?.body instanceof FormData) {
          receivedVariation = String(init.body.get("stem_variation_id") ?? "");
        }
        return new Response(zipPayload, { status: 200, headers: { "Content-Type": "application/zip" } });
      }),
    );

    const outcome = await elevenLabsMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-el-stems-1",
        modelCode: "audio-stem-separation",
        parameters: { stemVariation: "two_stems_v1" },
        references: [],
        endReference: null,
        audioReference: { path: audPath, mime: "audio/mpeg" },
        videoReference: null,
      },
      outPath,
    );

    expect(outcome).toMatchObject({ kind: "direct_file" });
    expect(calledUrl).toContain("https://api.elevenlabs.io/v1/music/stem-separation");
    expect(receivedVariation).toBe("two_stems_v1");
    expect((await readFile(outPath)).toString("utf8")).toBe("ID3vocals-track");
    expect(outcome.kind === "direct_file" && outcome.additionalStems?.some((s) => /instrumental/i.test(s.label))).toBe(true);
  });

  it("enforces Vertex Veo 422 mutual exclusion, sends Vertex Gemini audio inlineData, and routes Alibaba Wan 2.7 to wan2.7-r2v in reference_ingredients mode", async () => {
    const dir = await makeTempDir();
    const img1 = join(dir, "ref1.png");
    const img2 = join(dir, "ref2.png");
    const endImg = join(dir, "end.png");
    const outPath = join(dir, "out.mp4");
    const samplePng = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 60, g: 100, b: 70 } },
    }).png().toBuffer();
    await Promise.all([writeFile(img1, samplePng), writeFile(img2, samplePng), writeFile(endImg, samplePng)]);

    // 1. Vertex Veo MUST hard-reject mixing >1 references + endReference before making any outbound call
    const veoFetch = vi.fn();
    vi.stubGlobal("fetch", veoFetch);
    await expect(
      vertexMediaAdapter.submitOrExecute(
        fakeDb,
        {
          jobId: "job-veo-mixed-1",
          modelCode: "video-veo-fast-8s",
          parameters: { prompt: "Walk through courtyard", durationSeconds: 8, aspectRatio: "16:9", resolution: "720p" },
          references: [
            { path: img1, mime: "image/png", role: "character_face", label: "Bram" },
            { path: img2, mime: "image/png", role: "location", label: "Courtyard" },
          ],
          endReference: { path: endImg, mime: "image/png" },
          audioReference: null,
          videoReference: null,
        },
        outPath,
      ),
    ).rejects.toMatchObject({ status: 422, code: "INVALID_VIDEO_INPUT_MODE" });
    expect(veoFetch).not.toHaveBeenCalled();

    // 2. Vertex Gemini Multimodal LLM encodes `audio` as inlineData for Semantic Audio-Visual Audit
    let vertexAudioBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        vertexAudioBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"bgmLeakDetected":false}' }] } }],
            usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 20 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );
    const llmRes = await completeVertexLlm(fakeDb, {
      modelCode: "llm-gemini-flash",
      jsonMode: true,
      messages: [
        {
          role: "user",
          content: "Audit audio for leaked background music",
          audio: [{ mimeType: "audio/mpeg", base64Data: Buffer.from("ID3fakeaudio").toString("base64") }],
        },
      ],
    });
    expect(llmRes.text).toContain("bgmLeakDetected");
    const parts = ((vertexAudioBody as { contents?: Array<{ parts?: Array<{ inlineData?: { mimeType?: string } }> }> } | null)
      ?.contents?.[0]?.parts ?? []);
    expect(parts.some((p) => p.inlineData?.mimeType === "audio/mpeg")).toBe(true);

    // 3. Alibaba video-wan-standard routes to wan2.7-r2v in reference_ingredients mode with positional labels
    let aliPayload: Record<string, unknown> | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        aliPayload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ output: { task_id: "ali-r2v-task-123" } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );
    const aliRes = await alibabaMediaAdapter.submitOrExecute(
      fakeDb,
      {
        jobId: "job-ali-r2v-1",
        modelCode: "video-wan-standard",
        parameters: {
          prompt: "Bram inspects the compass in the stone courtyard",
          durationSeconds: 5,
          aspectRatio: "16:9",
          videoInputMode: "reference_ingredients",
        },
        references: [
          { path: img1, mime: "image/png", role: "character_face", label: "Bram" },
          { path: img2, mime: "image/png", role: "location", label: "Courtyard" },
        ],
        endReference: null,
        audioReference: null,
        videoReference: null,
      },
      outPath,
    );
    expect(aliRes).toMatchObject({ kind: "async_submitted", requestId: "ali-r2v-task-123" });
    expect((aliPayload as { model?: string } | null)?.model).toBe("wan2.7-r2v");
    const aliPrompt = String((aliPayload as { input?: { prompt?: string } } | null)?.input?.prompt ?? "");
    expect(aliPrompt).toContain("Image 1");
    expect(aliPrompt).toContain("Image 2");
  });
});

describe("IT2-03 & IT2-04 provider error & wake-key contracts", () => {
  it("classifies terminal NexaBot poll failures as 422 BAD_REQUEST non-failover (IT2-03)", async () => {
    const dir = await makeTempDir();
    const outPath = join(dir, "nexabot-fail.mp4");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ ok: true, status: "failed", error: "Upstream policy rejected prompt" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    await expect(
      nexabotMediaAdapter.waitForAsyncResult!(fakeDb, "nexabot_video", "nb-req-failed-1", {
        modelCode: "video-nexabot-omni",
        capabilities: {},
        keyId: "key-nexabot-1",
        directOutputPath: outPath,
      }),
    ).rejects.toMatchObject({
      name: "ProviderApiError",
      status: 422,
      code: "NEXABOT_JOB_FAILED",
      category: "BAD_REQUEST",
      shouldFailover: false,
    });
  });

  it("consumes ElevenLabs webhook wake hint once via cacheDeleteRaw instead of busy-looping (IT2-04)", async () => {
    const { cacheSetRaw, cacheGetRaw, clearLocalCacheForTests } = await import("@/lib/cache/cache-service");
    clearLocalCacheForTests();
    const dir = await makeTempDir();
    const outPath = join(dir, "eleven-wake.mp4");
    const requestId = "el-wake-req-1";
    await cacheSetRaw("elevenlabs-webhook-wake", requestId, "1", 120);

    let pollCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        pollCount += 1;
        return new Response(
          JSON.stringify({
            status: pollCount >= 2 ? "completed" : "processing",
            outputs: pollCount >= 2 ? [{ video_url: "https://api.elevenlabs.io/v1/result.mp4" }] : undefined,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const res = await elevenLabsMediaAdapter.waitForAsyncResult!(fakeDb, "lipsync", requestId, {
      modelCode: "video-lipsync",
      capabilities: {},
      keyId: "key-elevenlabs-1",
      directOutputPath: outPath,
    });
    expect(res).toMatchObject({ kind: "url", url: "https://api.elevenlabs.io/v1/result.mp4" });
    expect(pollCount).toBe(2);
    expect(await cacheGetRaw("elevenlabs-webhook-wake", requestId)).toBeNull();
  });
});
