import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createAdminReauthCookieValue,
  verifyAdminReauthCookieValue,
} from "@/lib/auth/admin-reauth";
import {
  decryptSecret,
  encryptSecret,
  isSecretsEncryptionConfigured,
  maskEmailIdentifier,
  maskSecretKey,
  maskVertexCredentialPrefix,
  sanitizeProviderErrorMessage,
  SecretConfigError,
} from "@/lib/crypto/secrets";
import {
  defaultPlanAllowedModels,
  MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT,
  modelRegistry,
} from "@/modules/generation/model-registry";
import { generationPricingEstimate } from "@/modules/generation/contracts";
import {
  alibabaEndpointConfigInput,
  buildAlibabaApiBaseUrl,
  buildElevenLabsApiBaseUrl,
  buildNexabotApiBaseUrl,
  buildVertexApiBaseUrl,
  elevenlabsEndpointConfigInput,
  nexabotEndpointConfigInput,
  vertexEndpointConfigInput,
} from "@/modules/generation/providers/config-store";
import {
  classifyProviderHttpError,
  validateVertexCredentialJson,
} from "@/modules/generation/providers/key-pool";
import { plansCatalog } from "@/modules/plans/catalog";

const TEST_ENC_KEY = "unit-test-secrets-encryption-key-0123456789abcdef";
const TEST_AUTH_SECRET = "unit-test-better-auth-secret-0123456789abcdef";
const tempDirs: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("secrets encryption (dedicated SECRETS_ENCRYPTION_KEY, no BETTER_AUTH_SECRET fallback)", () => {
  it("fails closed with SecretConfigError when SECRETS_ENCRYPTION_KEY is missing or too short even if BETTER_AUTH_SECRET is set", () => {
    vi.stubEnv("SECRETS_ENCRYPTION_KEY", "");
    vi.stubEnv("SECRETS_ENCRYPTION_KEY_FILE", "");
    vi.stubEnv("BETTER_AUTH_SECRET", TEST_AUTH_SECRET);

    expect(isSecretsEncryptionConfigured()).toBe(false);
    expect(() => encryptSecret("sk_live_secret_123456")).toThrow(SecretConfigError);
    expect(() => decryptSecret("v2:aaaa:bbbb:cccc")).toThrow(SecretConfigError);

    vi.stubEnv("SECRETS_ENCRYPTION_KEY", "too-short-31-characters-exactly");
    expect(isSecretsEncryptionConfigured()).toBe(false);
    expect(() => encryptSecret("sk_live_secret_123456")).toThrow(SecretConfigError);
  });

  it("loads key from SECRETS_ENCRYPTION_KEY_FILE and authenticates AES-256-GCM AAD purpose", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kisalora-secret-test-"));
    tempDirs.push(dir);
    const keyFile = join(dir, "secrets.key");
    await writeFile(keyFile, `${TEST_ENC_KEY}\n`, { mode: 0o600 });

    vi.stubEnv("SECRETS_ENCRYPTION_KEY", "");
    vi.stubEnv("SECRETS_ENCRYPTION_KEY_FILE", keyFile);

    expect(isSecretsEncryptionConfigured()).toBe(true);
    const payload = JSON.stringify({ type: "service_account", project_id: "kisalora-prod" });
    const encrypted = encryptSecret(payload, "provider-key:vertex:v1");
    expect(encrypted.startsWith("v2:")).toBe(true);
    expect(encrypted).not.toContain("kisalora-prod");

    expect(decryptSecret(encrypted, "provider-key:vertex:v1")).toBe(payload);
    // Purpose mismatch fails AAD/HKDF verification
    expect(decryptSecret(encrypted, "provider-key:alibaba:v1")).toBeNull();
    // Tampering fails GCM tag verification
    const parts = encrypted.split(":");
    parts[3] = `${parts[3]!.slice(0, -2)}ZZ`;
    expect(decryptSecret(parts.join(":"), "provider-key:vertex:v1")).toBeNull();
  });

  it("sanitizes provider error messages without leaking API keys, Bearer tokens, PEM private keys, or DB URLs", () => {
    const leaky = [
      "HTTP 401 for Bearer ya29.a0AfB_byC1234567890abcdef",
      "xi-api-key: sk_elevenlabs_secret_9876543210",
      "x-api-key: nxb_nexabot_secret_abcdef0123456789",
      "dashscope key sk-1234567890abcdefghijklmnop failed",
      "https://api.example.com/v1?key=AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz12345",
      "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj\n-----END PRIVATE KEY-----",
      "postgres://admin:supersecret@db.internal:5432/kisalora",
    ].join(" | ");

    const cleaned = sanitizeProviderErrorMessage(leaky);
    expect(cleaned).not.toContain("ya29.a0AfB_byC1234567890abcdef");
    expect(cleaned).not.toContain("sk_elevenlabs_secret_9876543210");
    expect(cleaned).not.toContain("nxb_nexabot_secret_abcdef0123456789");
    expect(cleaned).not.toContain("sk-1234567890abcdefghijklmnop");
    expect(cleaned).not.toContain("AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz12345");
    expect(cleaned).not.toContain("MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj");
    expect(cleaned).not.toContain("supersecret");
    expect(cleaned).toContain("[REDACTED]");
  });

  it("masks API keys, emails, and Vertex SA/WIF identifiers safely", () => {
    expect(maskSecretKey("sk-dashscope-1234567890abcd")).toBe("sk-das...abcd");
    expect(maskSecretKey("short")).toBe("sho***");
    expect(maskEmailIdentifier("kisalora-worker@kisalora-prod.iam.gserviceaccount.com")).toBe(
      "kisalo***@kisalora-prod.iam.gserviceaccount.com",
    );
    expect(
      maskVertexCredentialPrefix({
        authType: "service_account",
        clientEmail: "kisalora-worker@kisalora-prod.iam.gserviceaccount.com",
        projectId: "kisalora-prod",
      }),
    ).toBe("sa:kisalo***@kisalora-prod.iam.gserviceaccount.com");
    expect(
      maskVertexCredentialPrefix({
        authType: "external_account",
        audience: "//iam.googleapis.com/projects/123456/locations/global/workloadIdentityPools/p/providers/k",
      }),
    ).toMatch(/^wif:\.\.\./);
  });
});

describe("Vertex AI JSON credential validation (SA & WIF)", () => {
  it("accepts valid Service Account JSON and returns masked metadata without private key", () => {
    const validSa = JSON.stringify({
      type: "service_account",
      project_id: "kisalora-prod-01",
      private_key_id: "abcdef1234567890",
      private_key: "-----BEGIN PRIVATE KEY-----\nFAKE_KEY_BODY_FOR_UNIT_TEST_ONLY\n-----END PRIVATE KEY-----\n",
      client_email: "kisalora-ai@kisalora-prod-01.iam.gserviceaccount.com",
      token_uri: "https://oauth2.googleapis.com/token",
    });

    const result = validateVertexCredentialJson(validSa);
    expect(result.credentialType).toBe("gcp_service_account_json");
    expect(result.keyPrefix).toMatch(/^sa:kisalo\*\*\*@kisalora-prod-01/);
    expect(result.metadata.authType).toBe("service_account");
    expect(result.metadata.projectId).toBe("kisalora-prod-01");
    expect(result.metadata.privateKeyIdPrefix).toBe("abcdef12");
    expect(JSON.stringify(result.metadata)).not.toContain("PRIVATE KEY");
  });

  it("accepts valid Workload Identity Federation external_account JSON", () => {
    const validWif = JSON.stringify({
      type: "external_account",
      audience: "//iam.googleapis.com/projects/123456/locations/global/workloadIdentityPools/kisalora/providers/vps",
      subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
      token_url: "https://sts.googleapis.com/v1/token",
      credential_source: { file: "/run/secrets/oidc-token" },
      quota_project_id: "kisalora-prod-01",
    });

    const result = validateVertexCredentialJson(validWif);
    expect(result.credentialType).toBe("gcp_wif_json");
    expect(result.keyPrefix).toMatch(/^wif:/);
    expect(result.metadata.authType).toBe("external_account");
    expect(result.metadata.projectId).toBe("kisalora-prod-01");
  });

  it("rejects malformed JSON, oversized payloads (>64 KB), and invalid credential types", () => {
    expect(() => validateVertexCredentialJson("{not-json")).toThrow();
    expect(() => validateVertexCredentialJson(JSON.stringify({ type: "authorized_user" }))).toThrow();
    expect(() =>
      validateVertexCredentialJson(
        JSON.stringify({
          type: "service_account",
          project_id: "kisalora-prod-01",
          client_email: "not-an-email",
          private_key: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
        }),
      ),
    ).toThrow();
    const oversized = JSON.stringify({
      type: "service_account",
      project_id: "kisalora-prod-01",
      client_email: "a@b.iam.gserviceaccount.com",
      private_key: `-----BEGIN PRIVATE KEY-----\n${"A".repeat(70_000)}\n-----END PRIVATE KEY-----`,
    });
    expect(() => validateVertexCredentialJson(oversized)).toThrow();
  });
});

describe("anti-SSRF official provider base URL builders & config validation", () => {
  it("builds official Vertex AI, Alibaba Model Studio, and ElevenLabs URLs strictly from allowlisted fields", () => {
    expect(buildVertexApiBaseUrl("global")).toBe("https://aiplatform.googleapis.com");
    expect(buildVertexApiBaseUrl("us-central1")).toBe("https://us-central1-aiplatform.googleapis.com");
    expect(buildVertexApiBaseUrl("asia-southeast1")).toBe("https://asia-southeast1-aiplatform.googleapis.com");
    // Unrecognized/hostile region falls back safely to global official Google host
    expect(buildVertexApiBaseUrl("evil.example.com#")).toBe("https://aiplatform.googleapis.com");

    expect(buildAlibabaApiBaseUrl({ region: "ap-southeast-1", endpointMode: "dashscope_intl" })).toBe(
      "https://dashscope-intl.aliyuncs.com",
    );
    expect(buildAlibabaApiBaseUrl({ region: "us-east-1", endpointMode: "dashscope_intl" })).toBe(
      "https://dashscope-us.aliyuncs.com",
    );
    expect(
      buildAlibabaApiBaseUrl({
        region: "ap-southeast-1",
        endpointMode: "workspace_maas",
        workspaceId: "ws-kisalora-prod",
      }),
    ).toBe("https://ws-kisalora-prod.ap-southeast-1.maas.aliyuncs.com");
    // Hostile workspace ID cannot inject dots or slashes into hostname
    expect(
      buildAlibabaApiBaseUrl({
        region: "ap-southeast-1",
        endpointMode: "workspace_maas",
        workspaceId: "evil.attacker.com/path",
      }),
    ).toBe("https://dashscope-intl.aliyuncs.com");

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ELEVENLABS_BASE_URL", "http://169.254.169.254");
    expect(buildElevenLabsApiBaseUrl({ dataResidency: "global" })).toBe("https://api.elevenlabs.io");
    expect(buildElevenLabsApiBaseUrl({ dataResidency: "eu" })).toBe("https://api.eu.residency.elevenlabs.io");
    expect(buildElevenLabsApiBaseUrl({ dataResidency: "in" })).toBe("https://api.in.residency.elevenlabs.io");

    vi.stubEnv("NEXABOT_BASE_URL", "http://169.254.169.254");
    expect(buildNexabotApiBaseUrl()).toBe("https://nexabot.id");
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("NEXABOT_BASE_URL", "http://127.0.0.1:4123/");
    expect(buildNexabotApiBaseUrl()).toBe("http://127.0.0.1:4123");
  });

  it("rejects arbitrary raw URLs and invalid regions/workspace IDs in admin config schemas", () => {
    expect(
      vertexEndpointConfigInput.safeParse({
        authMode: "auto",
        projectId: "kisalora-prod-01",
        location: "global",
        videoLocation: "us-central1",
        videoStorageUri: "gs://kisalora-veo-out/jobs/",
      }).success,
    ).toBe(true);
    expect(
      vertexEndpointConfigInput.safeParse({
        location: "https://evil.example",
      }).success,
    ).toBe(false);
    expect(
      vertexEndpointConfigInput.safeParse({
        videoStorageUri: "https://evil.example/bucket",
      }).success,
    ).toBe(false);
    expect(
      vertexEndpointConfigInput.safeParse({
        baseUrl: "https://evil.example",
      }).success,
    ).toBe(false);

    expect(
      alibabaEndpointConfigInput.safeParse({
        region: "ap-southeast-1",
        endpointMode: "workspace_maas",
        workspaceId: "ws_kisalora_01",
      }).success,
    ).toBe(true);
    expect(
      alibabaEndpointConfigInput.safeParse({
        region: "cn-beijing",
      }).success,
    ).toBe(false);
    expect(
      alibabaEndpointConfigInput.safeParse({
        workspaceId: "evil.com/ssrf",
      }).success,
    ).toBe(false);

    expect(elevenlabsEndpointConfigInput.safeParse({ dataResidency: "eu", webhookEnabled: true }).success).toBe(true);
    expect(elevenlabsEndpointConfigInput.safeParse({ dataResidency: "mars" }).success).toBe(false);

    expect(nexabotEndpointConfigInput.safeParse({ nexabotPlanMode: "muse_api_unlimited" }).success).toBe(true);
    expect(nexabotEndpointConfigInput.safeParse({ nexabotPlanMode: "credits" }).success).toBe(true);
    expect(nexabotEndpointConfigInput.safeParse({ nexabotPlanMode: "invalid_mode" }).success).toBe(false);
    expect(nexabotEndpointConfigInput.safeParse({ baseUrl: "https://evil.example" }).success).toBe(false);
  });
});

describe("provider HTTP error taxonomy & failover classification", () => {
  it("classifies MODEL_PERMISSION without failover while failing over on auth, quota, rate limit, and outages", () => {
    expect(
      classifyProviderHttpError("elevenlabs", 403, '{"detail":{"status":"paid_plan_required"}}'),
    ).toMatchObject({ category: "MODEL_PERMISSION", shouldFailover: false });

    expect(
      classifyProviderHttpError("vertex", 403, '{"error":{"message":"Permission denied for model veo-3.1"}}'),
    ).toMatchObject({ category: "MODEL_PERMISSION", shouldFailover: false });

    expect(
      classifyProviderHttpError("alibaba", 401, '{"code":"InvalidApiKey"}'),
    ).toMatchObject({ category: "AUTH_INVALID", shouldFailover: true });

    expect(
      classifyProviderHttpError("alibaba", 400, '{"code":"Arrearage","message":"Account in arrearage"}'),
    ).toMatchObject({ category: "QUOTA_OR_BILLING", shouldFailover: true });

    expect(
      classifyProviderHttpError("vertex", 429, '{"error":{"status":"RESOURCE_EXHAUSTED"}}'),
    ).toMatchObject({ category: "RATE_LIMIT", shouldFailover: true });

    expect(
      classifyProviderHttpError("elevenlabs", 503, "Service Unavailable"),
    ).toMatchObject({ category: "PROVIDER_OUTAGE", shouldFailover: true });

    expect(
      classifyProviderHttpError("alibaba", 400, '{"message":"Invalid prompt parameter"}'),
    ).toMatchObject({ category: "BAD_REQUEST", shouldFailover: false });

    expect(
      classifyProviderHttpError("nexabot", 401, '{"ok":false,"error":"Invalid API key"}'),
    ).toMatchObject({ category: "AUTH_INVALID", shouldFailover: true });
    expect(
      classifyProviderHttpError("nexabot", 402, '{"ok":false,"error":"Insufficient credit"}'),
    ).toMatchObject({ category: "QUOTA_OR_BILLING", shouldFailover: true });
    expect(
      classifyProviderHttpError("nexabot", 429, '{"ok":false,"error":"Parallel slot full"}'),
    ).toMatchObject({ category: "RATE_LIMIT", shouldFailover: true });
    expect(
      classifyProviderHttpError("nexabot", 503, "Service Unavailable"),
    ).toMatchObject({ category: "PROVIDER_OUTAGE", shouldFailover: true });
    expect(
      classifyProviderHttpError("nexabot", 400, '{"ok":false,"error":"prompt is required"}'),
    ).toMatchObject({ category: "BAD_REQUEST", shouldFailover: false });
  });
});

describe("admin step-up re-authentication token security", () => {
  it("issues and verifies HMAC cookies bound to userId + sessionId and rejects expired or tampered tokens", () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("KISALORA_ENV", "test");
    vi.stubEnv("APP_URL", "http://127.0.0.1:3000");
    vi.stubEnv("BETTER_AUTH_SECRET", TEST_AUTH_SECRET);

    const now = 1_800_000_000_000;
    const token = createAdminReauthCookieValue("admin-user-1", "sess-abc", now);

    expect(verifyAdminReauthCookieValue(token, "admin-user-1", "sess-abc", now + 60_000)).toBe(true);
    expect(verifyAdminReauthCookieValue(token, "admin-user-2", "sess-abc", now + 60_000)).toBe(false);
    expect(verifyAdminReauthCookieValue(token, "admin-user-1", "sess-other", now + 60_000)).toBe(false);
    // Expired after 15 minutes
    expect(verifyAdminReauthCookieValue(token, "admin-user-1", "sess-abc", now + 15 * 60_000 + 1)).toBe(false);
    // Tampered signature
    expect(verifyAdminReauthCookieValue(`${token.slice(0, -3)}XYZ`, "admin-user-1", "sess-abc", now + 1000)).toBe(false);
    expect(verifyAdminReauthCookieValue(undefined, "admin-user-1", "sess-abc", now)).toBe(false);
  });
});

describe("4-provider 40-model catalog invariants & unit economics", () => {
  it("locks exact provider distribution, removes OpenRouter/fal/Flows, validates flat-rate NexaBot pricing, and fits Explorer trial video inside 45 welcome credits", () => {
    expect(modelRegistry).toHaveLength(40);
    const counts = { elevenlabs: 0, vertex: 0, alibaba: 0, nexabot: 0 };
    for (const model of modelRegistry) {
      counts[model.provider] += 1;
      expect(model.endpoint).not.toMatch(/openrouter|fal-ai|elevenlabs\/flows/i);
      expect(model.estimatedCostMicroUsd / model.credits).toBeLessThanOrEqual(
        MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT,
      );
    }
    expect(counts).toEqual({ elevenlabs: 15, vertex: 9, alibaba: 9, nexabot: 7 });

    // Flat-rate NexaBot video pricing stays constant regardless of clip duration
    expect(generationPricingEstimate("video-nexabot-muse2", "", undefined, { durationSeconds: 4 }).credits).toBe(10);
    expect(generationPricingEstimate("video-nexabot-muse2", "", undefined, { durationSeconds: 10 }).credits).toBe(10);
    expect(generationPricingEstimate("video-nexabot-muse2", "", undefined, { durationSeconds: 30 }).credits).toBe(10);
    expect(generationPricingEstimate("video-nexabot-omni", "", undefined, { durationSeconds: 3 }).credits).toBe(6);
    expect(generationPricingEstimate("video-nexabot-omni", "", undefined, { durationSeconds: 8 }).credits).toBe(6);
    expect(generationPricingEstimate("video-nexabot-omni", "", undefined, { durationSeconds: 15 }).credits).toBe(6);

    // Starter, Creator, and Studio include all 7 NexaBot models by default
    const nexabotCodes = modelRegistry.filter((m) => m.provider === "nexabot").map((m) => m.code);
    for (const planCode of ["starter", "creator", "studio"] as const) {
      for (const code of nexabotCodes) {
        expect(defaultPlanAllowedModels[planCode]).toContain(code);
      }
    }

    // Explorer 45 welcome credits afford full end-to-end trial (Master Sheet 7 + Storyboard Sheet 7 + Veo 3.1 Lite 4s 29 + 2 LLM)
    const explorer = plansCatalog.find((p) => p.code === "explorer")!;
    const trialVideo = modelRegistry.find((m) => m.code === "video-preview-4s")!;
    expect(explorer.limits.credits).toBe(45);
    expect(trialVideo.credits).toBe(29);
    expect(trialVideo.credits + 14).toBeLessThanOrEqual(explorer.limits.credits);
    expect(trialVideo.capabilities.allowWelcomeCredits).toBe(true);
    expect(defaultPlanAllowedModels.explorer).toContain("video-preview-4s");

    // Mask inpainting is strictly on Nano Banana 3 (default) + Wan 2.7 Image Pro (alt)
    const inpaintCodes = modelRegistry
      .filter((m) => m.capabilities.supportsMaskInpaint)
      .map((m) => m.code);
    expect(inpaintCodes).toEqual(["image-nano-banana-3", "image-wan-pro"]);
  });
});
