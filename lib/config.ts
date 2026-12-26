import { isAbsolute, resolve } from "node:path";
import { z } from "zod";

const databaseUrl = z.url({ protocol: /^postgres(?:ql)?$/ });
const optional = z.string().trim().min(1).optional();
const generationMode = z.enum(["off", "mock", "fal"]);
const paymentMode = z.enum(["off", "mock", "test", "live"]);
const storageBackend = z.enum(["local", "s3"]);

function readEnv(name: string) {
  return process.env[name]?.trim() || undefined;
}

function deploymentName() {
  return readEnv("KISALORA_ENV")
    ?? (process.env.NODE_ENV === "production" ? "production" : "development");
}

export function getGenerationProviderMode() {
  const deployment = deploymentName();
  const fallback = deployment === "development" || deployment === "test" ? "mock" : "off";
  return generationMode.parse(readEnv("AI_PROVIDER_MODE") ?? fallback);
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
  if (deployment === "production") return process.env.NODE_ENV === "production" && mode === "fal";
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

export function getDatabaseUrl() {
  const parsed = databaseUrl.safeParse(readEnv("DATABASE_URL"));
  if (!parsed.success) {
    throw new Error("Set DATABASE_URL to a PostgreSQL connection URL.");
  }
  return parsed.data;
}

export function getStorageRoot() {
  const path = readEnv("STORAGE_ROOT");
  if (path) {
    if (!isAbsolute(path)) {
      throw new Error("STORAGE_ROOT must be an absolute path.");
    }
    return path;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("Set STORAGE_ROOT to an absolute path in production.");
  }
  return resolve(".local/storage");
}

export function getStorageBackend() {
  return storageBackend.parse(readEnv("STORAGE_BACKEND") ?? "local");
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
  // Keep the HTTP exception limited to loopback-only built staging/test previews.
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
  const smtp = z.object({
    host: z.string().min(1),
    port: z.coerce.number().int().min(1).max(65535),
    from: z.email(),
  }).safeParse({
    host: readEnv("SMTP_HOST") ?? (settings.deployment === "production" ? undefined : "127.0.0.1"),
    port: readEnv("SMTP_PORT") ?? (settings.deployment === "production" ? 587 : settings.deployment === "test" ? 11025 : 1025),
    from: readEnv("MAIL_FROM") ?? (settings.deployment === "production" ? undefined : "no-reply@kisalora.test"),
  });
  const mail = mailTransport === "file" && settings.deployment === "staging"
    ? { transport: "file" as const }
    : mailTransport === "smtp" && smtp.success ? { transport: "smtp" as const, ...smtp.data } : null;
  if (!mail) throw new Error("Check MAIL_TRANSPORT, SMTP_HOST, SMTP_PORT and MAIL_FROM.");
  if ((settings.deployment === "development" || settings.deployment === "test" || localLoopbackPreview)
    && mail.transport === "smtp" && !["localhost", "127.0.0.1", "::1"].includes(mail.host)) {
    throw new Error("Local SMTP must target the loopback Mailpit service.");
  }

  return { ...settings, mail, url: url.origin, production: production && !localLoopbackPreview };
}
