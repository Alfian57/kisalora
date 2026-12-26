import { createHmac, timingSafeEqual } from "node:crypto";
import { referralCodeSchema } from "./contracts";

export const REFERRAL_COOKIE_NAME = "kisalora_ref";
export const REFERRAL_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

function fallbackSecret(): string {
  return process.env.BETTER_AUTH_SECRET?.trim() || "kisalora-dev-referral-secret-fallback-32";
}

function signCode(code: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(`kisalora:ref-cookie:${code}`)
    .digest("base64url");
}

export function encodeReferralCookie(rawCode: string, secret = fallbackSecret()): string | null {
  const parsed = referralCodeSchema.safeParse(rawCode);
  if (!parsed.success) return null;
  const sig = signCode(parsed.data, secret);
  return `${parsed.data}.${sig}`;
}

export function decodeReferralCookie(rawCookie: string | null | undefined, secret = fallbackSecret()): string | null {
  if (!rawCookie) return null;
  const dotIndex = rawCookie.lastIndexOf(".");
  if (dotIndex <= 0) return null;
  const rawCode = rawCookie.slice(0, dotIndex);
  const providedSig = rawCookie.slice(dotIndex + 1);
  const parsed = referralCodeSchema.safeParse(rawCode);
  if (!parsed.success) return null;

  const expectedSig = signCode(parsed.data, secret);
  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return parsed.data;
}
