import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { z } from "zod";

const databaseUrl = z.url({ protocol: /^postgres(?:ql)?$/ });
const redisUrlSchema = z.url({ protocol: /^rediss?$/ });
const optional = z.string().trim().min(1).optional();
const generationModeInput = z.enum(["off", "mock", "live"]);
export type GenerationProviderMode = "off" | "mock" | "live";
const paymentMode = z.enum(["off", "mock", "test", "live"]);
const storageBackend = z.enum(["local", "s3"]);
const cacheBackendSchema = z.enum(["redis", "memory", "off"]);
export type CacheBackend = z.infer<typeof cacheBackendSchema>;
const logLevelSchema = z.enum(["debug", "info", "warn", "error", "silent"]);

export type RedisCacheConfig = {
  backend: CacheBackend;
  url: string | undefined;
  keyPrefix: string;
  required: boolean;
  connectTimeoutMs: number;
  commandTimeoutMs: number;
};

export type LiveAiProvider = "elevenlabs" | "vertex" | "alibaba";

function readEnv(name: string) {
  return process.env[name]?.trim() || undefined;
}

function deploymentName() {
  return readEnv("KISALORA_ENV")
    ?? (process.env.NODE_ENV === "production" ? "production" : "development");
}

export function getDeploymentName() {
  return deploymentName();
}

export function getGenerationProviderMode(): GenerationProviderMode {
  const deployment = deploymentName();
  const fallback = deployment === "development" || deployment === "test" ? "mock" : "off";
  return generationModeInput.parse(readEnv("AI_PROVIDER_MODE") ?? fallback);
}

export function getPaymentProviderMode() {
  const deployment = deploymentName();
  const fallback = deployment === "development" || deployment === "test" ? "mock" : "off";
  return paymentMode.parse(readEnv("PAYMENT_PROVIDER_MODE") ?? fallback);
}

export function simulationEnabled(feature: "generation" | "payment") {
  const deployment = readEnv("KISALORA_ENV")
    ?? (process.env.NODE_ENV === "production" ? "production" : "development");
  if (!["development", "staging", "test"].includes(deployment)) return false;
  if (process.env.NODE_ENV === "production" && !["staging", "test"].includes(deployment)) return false;
  return feature === "generation"
    ? getGenerationProviderMode() === "mock"
    : getPaymentProviderMode() === "mock";
}

export function generationAvailable() {
  const deployment = readEnv("KISALORA_ENV")
    ?? (process.env.NODE_ENV === "production" ? "production" : "development");
  if (process.env.NODE_ENV === "production" && deployment === "development") return false;
  const mode = getGenerationProviderMode();
  if (deployment === "production") return process.env.NODE_ENV === "production" && mode === "live";
  return ["development", "staging", "test"].includes(deployment) && mode !== "off";
}

export function paymentAvailable() {
  const deployment = readEnv("KISALORA_ENV")
    ?? (process.env.NODE_ENV === "production" ? "production" : "development");
  if (process.env.NODE_ENV === "production" && deployment === "development") return false;
  const mode = getPaymentProviderMode();
  if (deployment === "production") return process.env.NODE_ENV === "production" && mode === "live";
  if (deployment === "staging") return mode === "mock" || mode === "test";
  return ["development", "test"].includes(deployment) && (mode === "mock" || mode === "test");
}

export function getSecretsEncryptionKey(): string {
  const inline = readEnv("SECRETS_ENCRYPTION_KEY");
  if (inline && inline.length >= 32) return inline;

  const keyFile = readEnv("SECRETS_ENCRYPTION_KEY_FILE");
  if (keyFile) {
    const content = readFileSync(/* turbopackIgnore: true */ keyFile, "utf8").trim();
    if (content.length >= 32) return content;
  }

  throw new Error("Set SECRETS_ENCRYPTION_KEY (or SECRETS_ENCRYPTION_KEY_FILE) with at least 32 characters.");
}

export function getDatabaseUrl() {
  const parsed = databaseUrl.safeParse(readEnv("DATABASE_URL"));
  if (!parsed.success) {
    throw new Error("Set DATABASE_URL to a PostgreSQL connection URL.");
  }
  return parsed.data;
}

function parseBoundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function getCacheConfig(): RedisCacheConfig {
  const rawUrl = readEnv("REDIS_URL");
  const defaultBackend: CacheBackend = rawUrl ? "redis" : "memory";
  const backend = cacheBackendSchema.parse(readEnv("CACHE_BACKEND")?.toLowerCase() ?? defaultBackend);

  let url: string | undefined;
  if (backend === "redis") {
    const parsed = redisUrlSchema.safeParse(rawUrl);
    if (!parsed.success) {
      throw new Error("Set REDIS_URL to a valid redis:// or rediss:// URL when CACHE_BACKEND=redis.");
    }
    const parsedUrl = new URL(parsed.data);
    const isLoopback = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(parsedUrl.hostname);
    if (process.env.NODE_ENV === "production" && !isLoopback && !parsedUrl.password) {
      throw new Error("REDIS_URL must include authentication credentials in production.");
    }
    url = parsed.data;
  }

  const deployment = deploymentName();
  const keyPrefix = (readEnv("REDIS_KEY_PREFIX") ?? `kisalora:${deployment}:v1`).replace(/:+$/, "");
  const required = readEnv("REDIS_REQUIRED") === "true";
  const connectTimeoutMs = parseBoundedInt(readEnv("REDIS_CONNECT_TIMEOUT_MS"), 2_000, 250, 15_000);
  const commandTimeoutMs = parseBoundedInt(readEnv("REDIS_COMMAND_TIMEOUT_MS"), 300, 50, 5_000);

  return { backend, url, keyPrefix, required, connectTimeoutMs, commandTimeoutMs };
}

export function getStorageBackend() {
  return storageBackend.parse(readEnv("STORAGE_BACKEND") ?? "local");
}

/**
 * Returns true when local private media/exports should be delegated to Nginx via `X-Accel-Redirect`.
 * Disabled for S3 storage, non-production builds, tests, explicit opt-out (`LOCAL_MEDIA_ACCEL_REDIRECT=false`),
 * and local loopback staging previews (e.g. `bun run start:all` running `next start` without Nginx).
 */
export function shouldUseLocalAccelRedirect(): boolean {
  if (getStorageBackend() !== "local") return false;
  if (process.env.NODE_ENV !== "production") return false;
  const deployment = deploymentName();
  if (deployment === "test") return false;
  const explicit = readEnv("LOCAL_MEDIA_ACCEL_REDIRECT")?.toLowerCase();
  if (explicit === "false" || explicit === "0" || explicit === "off") return false;
  if (explicit === "true" || explicit === "1" || explicit === "on") return true;
  if (deployment === "staging") {
    const appUrl = readEnv("APP_URL");
    if (appUrl) {
      try {
        const parsed = new URL(appUrl);
        if (parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]", "::1"].includes(parsed.hostname)) {
          return false;
        }
      } catch {
        // Fall through to default true
      }
    }
  }
  return true;
}

export function getStorageRoot() {
  const path = readEnv("STORAGE_ROOT");
  if (path) {
    if (!isAbsolute(path)) {
      throw new Error("STORAGE_ROOT must be an absolute path.");
    }
    return path;
  }
  if (process.env.NODE_ENV === "production" && getStorageBackend() === "local") {
    throw new Error("Set STORAGE_ROOT to an absolute path in production when STORAGE_BACKEND=local.");
  }
  return resolve(".local/storage");
}

/**
 * Returns the directory for ephemeral processing temp files (upload validation, FFmpeg, ZIP staging).
 * In `local` mode this lives on the same filesystem as STORAGE_ROOT for atomic link().
 * In `s3` mode this lives strictly in an isolated scratch directory so persistent STORAGE_ROOT is never touched.
 */
export function getScratchDir() {
  if (getStorageBackend() === "s3") {
    const custom = readEnv("STORAGE_SCRATCH_DIR");
    if (custom) {
      if (!isAbsolute(custom)) throw new Error("STORAGE_SCRATCH_DIR must be an absolute path.");
      return custom;
    }
    return join(tmpdir(), "kisalora-scratch");
  }
  return join(getStorageRoot(), "temporary");
}

export function getStorageDiskThresholds(): {
  maxDiskBytes: number | null;
  minFreeBytes: number;
} {
  const rawMax = readEnv("STORAGE_MAX_DISK_BYTES");
  const rawMin = readEnv("STORAGE_MIN_FREE_BYTES");
  const parsedMax = rawMax ? Number(rawMax) : Number.NaN;
  const parsedMin = rawMin ? Number(rawMin) : Number.NaN;
  return {
    maxDiskBytes: Number.isSafeInteger(parsedMax) && parsedMax > 0 ? parsedMax : null,
    minFreeBytes: Number.isSafeInteger(parsedMin) && parsedMin > 0 ? parsedMin : 512_000_000,
  };
}

export function getImportPortableMaxBytes(): number {
  return 95_000_000;
}

export function getMetricsScrapeToken(): string | undefined {
  const token = readEnv("METRICS_SCRAPE_TOKEN");
  if (!token || token.length < 32) return undefined;
  return token;
}

export function getWelcomeDailyGrantCap(): number {
  const raw = readEnv("WELCOME_DAILY_GRANT_CAP");
  if (!raw) return 500;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 500;
  return parsed;
}

export function isElevenLabsWebhookEnabled(): boolean {
  return readEnv("ELEVENLABS_WEBHOOK_ENABLED") === "true";
}

export function getElevenLabsWebhookSecret(): string | undefined {
  return readEnv("ELEVENLABS_WEBHOOK_SECRET");
}

export function getProviderMediaHostSuffixes(provider: LiveAiProvider): string[] {
  if (provider === "elevenlabs") {
    const custom = readEnv("ELEVENLABS_MEDIA_HOST_SUFFIXES");
    if (custom) {
      return custom.split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean);
    }
    return ["elevenlabs.io", "storage.googleapis.com"];
  }
  if (provider === "vertex") {
    const custom = readEnv("VERTEX_MEDIA_HOST_SUFFIXES");
    if (custom) {
      return custom.split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean);
    }
    return ["storage.googleapis.com", "aiplatform.googleapis.com"];
  }
  const custom = readEnv("ALIBABA_MEDIA_HOST_SUFFIXES");
  if (custom) {
    return custom.split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  }
  return ["oss-accelerate.aliyuncs.com", "aliyuncs.com"];
}

export function getElevenLabsMediaHostSuffixes(): string[] {
  return getProviderMediaHostSuffixes("elevenlabs");
}

export function getVertexDefaultEnvConfig() {
  return {
    projectId: readEnv("VERTEX_AI_PROJECT_ID") ?? readEnv("GOOGLE_CLOUD_PROJECT"),
    location: readEnv("VERTEX_AI_LOCATION") ?? "global",
    videoLocation: readEnv("VERTEX_AI_VIDEO_LOCATION") ?? "us-central1",
    videoStorageUri: readEnv("VERTEX_AI_VIDEO_STORAGE_URI"),
    credentialsPath: readEnv("GOOGLE_APPLICATION_CREDENTIALS"),
  };
}

export function getAlibabaDefaultEnvConfig() {
  return {
    region: readEnv("ALIBABA_MODEL_STUDIO_REGION") ?? "ap-southeast-1",
    workspaceId: readEnv("ALIBABA_MODEL_STUDIO_WORKSPACE_ID"),
    endpointMode: (readEnv("ALIBABA_MODEL_STUDIO_ENDPOINT_MODE") as "dashscope_intl" | "workspace_maas" | undefined)
      ?? (readEnv("ALIBABA_MODEL_STUDIO_WORKSPACE_ID") ? "workspace_maas" : "dashscope_intl"),
  };
}

export function getLogLevel() {
  const fallback = deploymentName() === "test" ? "warn" : "info";
  return logLevelSchema.parse(readEnv("LOG_LEVEL")?.toLowerCase() ?? fallback);
}

export function getReferralHoldDays() {
  const raw = readEnv("REFERRAL_HOLD_DAYS");
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.min(parsed, 30);
}

export function getS3StorageConfig() {
  const parsed = z.object({
    endpoint: z.url({ protocol: /^https?$/ }).optional(),
    region: z.string().trim().min(1).default("us-east-1"),
    bucket: z.string().trim().min(3).max(63),
    accessKeyId: z.string().trim().min(1),
    secretAccessKey: z.string().min(1),
    forcePathStyle: z.boolean().default(true),
  }).safeParse({
    endpoint: readEnv("S3_ENDPOINT"),
    region: readEnv("S3_REGION") ?? "us-east-1",
    bucket: readEnv("S3_BUCKET"),
    accessKeyId: readEnv("S3_ACCESS_KEY_ID"),
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    forcePathStyle: readEnv("S3_FORCE_PATH_STYLE") !== "false",
  });
  if (!parsed.success) throw new Error("Check S3_ENDPOINT, S3_REGION, S3_BUCKET, and S3 credentials.");
  const settings = parsed.data;
  if (process.env.NODE_ENV === "production" && settings.endpoint && new URL(settings.endpoint).protocol !== "https:") {
    throw new Error("S3_ENDPOINT must use HTTPS in production.");
  }
  if (settings.endpoint && new URL(settings.endpoint).username) {
    throw new Error("S3_ENDPOINT must not include credentials.");
  }
  if (settings.endpoint && new URL(settings.endpoint).password) {
    throw new Error("S3_ENDPOINT must not include credentials.");
  }
  return settings;
}

const authConfig = z.object({
  url: z.url({ protocol: /^https?$/ }),
  secret: z.string().min(32),
  googleClientId: optional,
  googleClientSecret: optional,
  deployment: z.enum(["development", "test", "staging", "production"]),
});

export function getAuthConfig() {
  const production = process.env.NODE_ENV === "production";
  const parsed = authConfig.safeParse({
    url: readEnv("APP_URL") ?? (production ? undefined : "http://localhost:3000"),
    secret: readEnv("BETTER_AUTH_SECRET"),
    googleClientId: readEnv("GOOGLE_CLIENT_ID"),
    googleClientSecret: readEnv("GOOGLE_CLIENT_SECRET"),
    deployment: deploymentName(),
  });

  if (!parsed.success) {
    throw new Error("Check APP_URL and BETTER_AUTH_SECRET.");
  }

  const settings = parsed.data;
  const url = new URL(settings.url);
  const localLoopbackPreview = (settings.deployment === "staging" || settings.deployment === "test")
    && url.protocol === "http:"
    && ["localhost", "127.0.0.1", "[::1]", "::1"].includes(url.hostname);
  if (url.href !== `${url.origin}/` || (production && url.protocol !== "https:" && !localLoopbackPreview)) {
    throw new Error("APP_URL must be a site origin and must use HTTPS in production.");
  }
  if (Boolean(settings.googleClientId) !== Boolean(settings.googleClientSecret)) {
    throw new Error("Set both Google OAuth credentials or leave both empty.");
  }
  if (production && settings.deployment === "development") {
    throw new Error("Choose staging or production when running a built app.");
  }
  const mailTransport = readEnv("MAIL_TRANSPORT") ?? (settings.deployment === "staging" ? "file" : "smtp");
  const smtpUser = readEnv("SMTP_USER");
  const smtpPass = readEnv("SMTP_PASS");
  if (Boolean(smtpUser) !== Boolean(smtpPass)) {
    throw new Error("Set both SMTP_USER and SMTP_PASS or leave both empty.");
  }
  const parseOptionalBool = (key: string) => {
    const raw = readEnv(key)?.toLowerCase();
    if (raw === undefined) return undefined;
    if (raw === "true" || raw === "1") return true;
    if (raw === "false" || raw === "0") return false;
    return "invalid" as const;
  };
  const smtpSecure = parseOptionalBool("SMTP_SECURE");
  const smtpRequireTls = parseOptionalBool("SMTP_REQUIRE_TLS");
  if (smtpSecure === "invalid" || smtpRequireTls === "invalid") {
    throw new Error("Check MAIL_TRANSPORT, SMTP_HOST, SMTP_PORT and MAIL_FROM.");
  }
  const smtp = z.object({
    host: z.string().min(1),
    port: z.coerce.number().int().min(1).max(65535),
    from: z.email(),
  }).safeParse({
    host: readEnv("SMTP_HOST") ?? (settings.deployment === "production" ? undefined : "127.0.0.1"),
    port: readEnv("SMTP_PORT") ?? (settings.deployment === "production" ? 587 : settings.deployment === "test" ? 11025 : 1025),
    from: readEnv("MAIL_FROM") ?? (settings.deployment === "production" ? undefined : "no-reply@kisalora.test"),
  });
  type SmtpMailConfig = {
    transport: "smtp";
    host: string;
    port: number;
    from: string;
    user?: string;
    pass?: string;
    secure?: boolean;
    requireTls?: boolean;
  };
  let smtpConfig: SmtpMailConfig | null = null;
  if (mailTransport === "smtp" && smtp.success) {
    smtpConfig = { transport: "smtp", ...smtp.data };
    if (smtpUser && smtpPass) {
      smtpConfig.user = smtpUser;
      smtpConfig.pass = smtpPass;
    }
    if (smtpSecure !== undefined) smtpConfig.secure = smtpSecure;
    if (smtpRequireTls !== undefined) smtpConfig.requireTls = smtpRequireTls;
  }
  const mail = mailTransport === "file" && settings.deployment === "staging"
    ? { transport: "file" as const }
    : smtpConfig;
  if (!mail) throw new Error("Check MAIL_TRANSPORT, SMTP_HOST, SMTP_PORT and MAIL_FROM.");
  if ((settings.deployment === "development" || settings.deployment === "test" || localLoopbackPreview)
    && mail.transport === "smtp" && !["localhost", "127.0.0.1", "::1"].includes(mail.host)) {
    throw new Error("Local SMTP must target the loopback Mailpit service.");
  }

  return { ...settings, mail, url: url.origin, production: production && !localLoopbackPreview };
}
