import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const CIPHER_PREFIX = "v2";
const LEGACY_CIPHER_PREFIX = "v1";
const MIN_SECRET_KEY_LENGTH = 32;
const HKDF_SALT = Buffer.from("kisalora:secrets:hkdf:v2", "utf8");

export class SecretConfigError extends Error {
  readonly code = "SECRETS_ENCRYPTION_KEY_MISSING";
  constructor(message: string) {
    super(message);
    this.name = "SecretConfigError";
  }
}

function readRawEncryptionKey(): string {
  const inline = process.env.SECRETS_ENCRYPTION_KEY?.trim();
  if (inline && inline.length > 0) return inline;

  const keyFile = process.env.SECRETS_ENCRYPTION_KEY_FILE?.trim();
  if (keyFile && keyFile.length > 0) {
    try {
      const contents = readFileSync(/* turbopackIgnore: true */ keyFile, "utf8").trim();
      if (contents.length > 0) return contents;
    } catch {
      throw new SecretConfigError("Failed to read SECRETS_ENCRYPTION_KEY_FILE.");
    }
  }

  return "";
}

export function isSecretsEncryptionConfigured(): boolean {
  try {
    return readRawEncryptionKey().length >= MIN_SECRET_KEY_LENGTH;
  } catch {
    return false;
  }
}

function derivePurposeKey(purpose: string): Buffer {
  const raw = readRawEncryptionKey();
  if (raw.length < MIN_SECRET_KEY_LENGTH) {
    throw new SecretConfigError(
      `SECRETS_ENCRYPTION_KEY (or SECRETS_ENCRYPTION_KEY_FILE) with at least ${MIN_SECRET_KEY_LENGTH} characters is required for secret encryption.`,
    );
  }
  return Buffer.from(
    hkdfSync("sha256", Buffer.from(raw, "utf8"), HKDF_SALT, Buffer.from(`kisalora:${purpose}`, "utf8"), 32),
  );
}

export function encryptSecret(plaintext: string, purpose = "provider-secrets-v1"): string {
  const key = derivePurposeKey(purpose);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(purpose, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${CIPHER_PREFIX}:${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

/**
 * Decrypts an AES-256-GCM payload produced by encryptSecret().
 * Throws SecretConfigError if SECRETS_ENCRYPTION_KEY is missing/invalid;
 * returns null only when the ciphertext is malformed or fails GCM authentication.
 */
export function decryptSecret(payload: string, purpose = "provider-secrets-v1"): string | null {
  const key = derivePurposeKey(purpose);
  const parts = payload.split(":");
  if (parts.length !== 4 || (parts[0] !== CIPHER_PREFIX && parts[0] !== LEGACY_CIPHER_PREFIX)) {
    return null;
  }
  try {
    const iv = Buffer.from(parts[1]!, "base64url");
    const tag = Buffer.from(parts[2]!, "base64url");
    const ciphertext = Buffer.from(parts[3]!, "base64url");
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    if (parts[0] === CIPHER_PREFIX) {
      decipher.setAAD(Buffer.from(purpose, "utf8"));
    }
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function maskSecretKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length <= 10) return `${trimmed.slice(0, 3)}***`;
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

export function maskEmailIdentifier(email: string): string {
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");
  if (at <= 2) return "***@***";
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  const visible = local.slice(0, Math.min(6, Math.max(2, local.length - 3)));
  return `${visible}***@${domain}`;
}

export function maskVertexCredentialPrefix(input: {
  authType: "service_account" | "external_account";
  clientEmail?: string;
  audience?: string;
  projectId?: string;
}): string {
  if (input.authType === "service_account" && input.clientEmail) {
    return `sa:${maskEmailIdentifier(input.clientEmail)}`.slice(0, 64);
  }
  if (input.authType === "external_account" && input.audience) {
    const cleaned = input.audience.replace(/^\/\//, "");
    const tail = cleaned.length > 36 ? `...${cleaned.slice(-33)}` : cleaned;
    return `wif:${tail}`.slice(0, 64);
  }
  return `gcp:${input.projectId ?? "credential"}`.slice(0, 64);
}

const PROVIDER_ERROR_SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /xi-api-key["':=\s]+[A-Za-z0-9._-]{8,}/gi,
  /x-api-key["':=\s]+[A-Za-z0-9._-]{8,}/gi,
  /nxb_[A-Za-z0-9_-]{12,}/gi,
  /([?&]key=)[A-Za-z0-9._~+/=-]{8,}/gi,
  /sk-or-v1-[A-Za-z0-9_-]{12,}/gi,
  /sk-ant-[A-Za-z0-9_-]{12,}/gi,
  /sk-proj-[A-Za-z0-9_-]{12,}/gi,
  /sk-[A-Za-z0-9_-]{16,}/g,
  /sk_[A-Za-z0-9]{16,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /whsec_[A-Za-z0-9+/=_-]{8,}/g,
  /ksl_[A-Za-z0-9_-]{8,}/g,
  /postgres(?:ql)?:\/\/[^\s"'<>]+/gi,
  /rediss?:\/\/[^\s"'<>]+/gi,
];

export function sanitizeProviderErrorMessage(raw: string, maxLength = 280): string {
  let clean = raw.replace(/\s+/g, " ").trim();
  for (const pattern of PROVIDER_ERROR_SECRET_PATTERNS) {
    clean = clean.replace(pattern, "[REDACTED]");
  }
  return clean.slice(0, maxLength);
}
