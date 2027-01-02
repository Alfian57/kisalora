import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildAlibabaApiBaseUrl,
  buildElevenLabsApiBaseUrl,
  buildVertexApiBaseUrl,
  defaultProviderSeed,
  getEnvBudgetDefaults,
  providerAuditEntityId,
} from "@/modules/generation/providers/config-store";
import {
  classifyProviderHttpError,
  isElevenLabsFailoverStatus,
  ProviderApiError,
} from "@/modules/generation/providers/key-pool";
import { readSafeFileBuffer } from "@/modules/generation/providers/media-utils";
import { resolveVertexLocationForModel } from "@/modules/generation/providers/vertex";

describe("provider key-pool classification & config-store builders (TEST-P0-7)", () => {
  it("classifies HTTP errors accurately across all 3 active providers", () => {
    // Model permission must NOT failover a healthy key
    expect(classifyProviderHttpError("elevenlabs", 403, '{"detail":"paid_plan_required"}')).toEqual({
      category: "MODEL_PERMISSION",
      shouldFailover: false,
      code: "ELEVENLABS_MODEL_PERMISSION",
    });
    expect(classifyProviderHttpError("vertex", 403, "PERMISSION_DENIED on model access")).toMatchObject({
      category: "MODEL_PERMISSION",
      shouldFailover: false,
    });
    expect(classifyProviderHttpError("alibaba", 403, "model_access_denied")).toMatchObject({
      category: "MODEL_PERMISSION",
      shouldFailover: false,
    });

    // Auth invalid / 401 / 403 generic
    expect(classifyProviderHttpError("vertex", 401, "UNAUTHENTICATED")).toMatchObject({
      category: "AUTH_INVALID",
      shouldFailover: true,
    });
    expect(classifyProviderHttpError("alibaba", 403, "forbidden")).toMatchObject({
      category: "AUTH_INVALID",
      shouldFailover: true,
      code: "ALIBABA_FORBIDDEN",
    });

    // Quota / billing
    expect(classifyProviderHttpError("alibaba", 400, "Arrearage detected")).toMatchObject({
      category: "QUOTA_OR_BILLING",
      shouldFailover: true,
    });
    expect(classifyProviderHttpError("elevenlabs", 402, "quota_exceeded")).toMatchObject({
      category: "QUOTA_OR_BILLING",
      shouldFailover: true,
    });

    // Rate limit
    expect(classifyProviderHttpError("vertex", 429, "RESOURCE_EXHAUSTED")).toMatchObject({
      category: "RATE_LIMIT",
      shouldFailover: true,
    });
    expect(classifyProviderHttpError("elevenlabs", 429, "too_many_concurrent_requests")).toMatchObject({
      category: "RATE_LIMIT",
      shouldFailover: true,
    });

    // Provider outage 5xx
    expect(classifyProviderHttpError("vertex", 503, "service unavailable")).toMatchObject({
      category: "PROVIDER_OUTAGE",
      shouldFailover: true,
      code: "VERTEX_HTTP_503",
    });

    // Bad request 4xx
    expect(classifyProviderHttpError("alibaba", 400, "invalid prompt parameter")).toMatchObject({
      category: "BAD_REQUEST",
      shouldFailover: false,
      code: "ALIBABA_HTTP_400",
    });

    // Back-compat ElevenLabs failover helper
    expect(isElevenLabsFailoverStatus(403, "paid_plan_required")).toBe(true);
    expect(isElevenLabsFailoverStatus(400, "bad input")).toBe(false);
    expect(isElevenLabsFailoverStatus(429, "")).toBe(true);
  });

  it("builds safe anti-SSRF official base URLs and enforces BUG-006 eu-central-1 workspace guard", () => {
    expect(buildVertexApiBaseUrl("global")).toBe("https://aiplatform.googleapis.com");
    expect(buildVertexApiBaseUrl("us-central1")).toBe("https://us-central1-aiplatform.googleapis.com");
    expect(buildVertexApiBaseUrl("evil.example.com")).toBe("https://aiplatform.googleapis.com");

    expect(buildAlibabaApiBaseUrl({ region: "ap-southeast-1" })).toBe("https://dashscope-intl.aliyuncs.com");
    expect(buildAlibabaApiBaseUrl({ region: "us-east-1" })).toBe("https://dashscope-us.aliyuncs.com");
    expect(
      buildAlibabaApiBaseUrl({
        region: "eu-central-1",
        endpointMode: "workspace_maas",
        workspaceId: "ws-abc123",
      }),
    ).toBe("https://ws-abc123.eu-central-1.maas.aliyuncs.com");

    expect(() => buildAlibabaApiBaseUrl({ region: "eu-central-1" })).toThrow(ProviderApiError);
    expect(() => buildAlibabaApiBaseUrl({ region: "eu-central-1", endpointMode: "dashscope_intl" })).toThrow(/WORKSPACE_ID_REQUIRED|Workspace ID/i);

    const prev = process.env.ELEVENLABS_BASE_URL;
    delete process.env.ELEVENLABS_BASE_URL;
    try {
      expect(buildElevenLabsApiBaseUrl({})).toBe("https://api.elevenlabs.io");
      expect(buildElevenLabsApiBaseUrl({ dataResidency: "eu" })).toBe("https://api.eu.residency.elevenlabs.io");
      expect(buildElevenLabsApiBaseUrl({ dataResidency: "in" })).toBe("https://api.in.residency.elevenlabs.io");
    } finally {
      if (prev !== undefined) process.env.ELEVENLABS_BASE_URL = prev;
    }
  });

  it("forces global location for Vertex global-only models (BUG-007)", () => {
    expect(resolveVertexLocationForModel("gemini-nano-banana-3", "us-central1")).toBe("global");
    expect(resolveVertexLocationForModel("gemini-4-flash", "europe-west1")).toBe("global");
    expect(resolveVertexLocationForModel("gemini-omni-1", "asia-southeast1")).toBe("global");
    expect(resolveVertexLocationForModel("veo-3.1-generate-001", "us-central1")).toBe("us-central1");
    expect(resolveVertexLocationForModel("veo-3.1-generate-001", "")).toBe("global");
  });

  it("provides deterministic provider audit entity UUIDs, env defaults, and provider seeds", () => {
    const ids = [
      providerAuditEntityId("elevenlabs"),
      providerAuditEntityId("vertex"),
      providerAuditEntityId("alibaba"),
      providerAuditEntityId("nexabot"),
    ];
    expect(new Set(ids).size).toBe(4);
    for (const provider of ["elevenlabs", "vertex", "alibaba", "nexabot"] as const) {
      const seed = defaultProviderSeed(provider);
      expect(seed.provider).toBe(provider);
      expect(seed.enabled).toBe(provider !== "nexabot");
      const budgets = getEnvBudgetDefaults(provider);
      expect(typeof budgets).toBe("object");
    }
  });

  it("reads full file contents safely and rejects oversized or empty files (BUG-051a)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kisalora-media-utils-"));
    try {
      const filePath = join(dir, "sample.bin");
      const content = Buffer.alloc(65_536, 0xab);
      await writeFile(filePath, content);
      const read = await readSafeFileBuffer(filePath, 100_000, "elevenlabs");
      expect(read.equals(content)).toBe(true);

      await expect(readSafeFileBuffer(filePath, 1024, "elevenlabs")).rejects.toMatchObject({
        status: 422,
        code: "REFERENCE_TOO_LARGE",
      });

      const emptyPath = join(dir, "empty.bin");
      await writeFile(emptyPath, Buffer.alloc(0));
      await expect(readSafeFileBuffer(emptyPath, 1024, "vertex")).rejects.toMatchObject({
        status: 422,
        code: "REFERENCE_TOO_LARGE",
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
