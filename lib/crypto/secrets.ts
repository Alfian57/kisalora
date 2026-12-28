import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const CIPHER_PREFIX = "v1";

function derivePurposeKey(purpose: string): Buffer {
  const raw = process.env.SECRETS_ENCRYPTION_KEY?.trim() || process.env.BETTER_AUTH_SECRET?.trim() || "";
  if (raw.length < 16) {
    throw new Error("SECRETS_ENCRYPTION_KEY or BETTER_AUTH_SECRET (>= 16 chars) is required for secret encryption.");
  }
  return createHash("sha256").update(`kisalora:${purpose}:${raw}`).digest();
}

export function encryptSecret(plaintext: string, purpose = "provider-secrets-v1"): string {
  const key = derivePurposeKey(purpose);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${CIPHER_PREFIX}:${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptSecret(payload: string, purpose = "provider-secrets-v1"): string | null {
  try {
    const parts = payload.split(":");
    if (parts.length !== 4 || parts[0] !== CIPHER_PREFIX) return null;
    const key = derivePurposeKey(purpose);
    const iv = Buffer.from(parts[1]!, "base64url");
    const tag = Buffer.from(parts[2]!, "base64url");
    const ciphertext = Buffer.from(parts[3]!, "base64url");
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function maskSecretKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length <= 10) return `${trimmed.slice(0, 3)}***`;
  return `${trimmed.slice(0, 7)}...${trimmed.slice(-4)}`;
}
