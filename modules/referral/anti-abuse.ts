import { createHmac } from "node:crypto";

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

/**
 * Normalizes email addresses to prevent trivial self-referral abuse via +aliases or Gmail dot tricks.
 */
export function canonicalizeEmailForAbuse(rawEmail: string): string {
  const trimmed = rawEmail.trim().toLowerCase();
  const atIndex = trimmed.lastIndexOf("@");
  if (atIndex <= 0) return trimmed;
  let local = trimmed.slice(0, atIndex);
  let domain = trimmed.slice(atIndex + 1);

  const plusIndex = local.indexOf("+");
  if (plusIndex >= 0) {
    local = local.slice(0, plusIndex);
  }
  if (GMAIL_DOMAINS.has(domain)) {
    domain = "gmail.com";
    local = local.replace(/\./g, "");
  }
  return `${local}@${domain}`;
}

export function hashIpForReferral(ip: string | null | undefined, secret: string): string | null {
  const cleaned = ip?.trim();
  if (!cleaned) return null;
  return createHmac("sha256", secret)
    .update(`kisalora:ref-ip:${cleaned}`)
    .digest("hex");
}

export function maskEmailForPrivacy(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf("@");
  if (atIndex <= 1) return "***";
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

export type AbuseCheckInput = {
  referrerUserId: string;
  refereeUserId: string;
  referrerEmail: string;
  refereeEmail: string;
  hasReverseReferral: boolean;
  recentSameIpCount: number;
  ipVelocityLimit: number;
};

export type AbuseCheckResult =
  | { outcome: "reject"; reason: string }
  | { outcome: "hold_review"; reason: string }
  | { outcome: "allow" };

export function evaluateReferralAbuse(input: AbuseCheckInput): AbuseCheckResult {
  if (input.referrerUserId === input.refereeUserId) {
    return { outcome: "reject", reason: "SELF_REFERRAL" };
  }
  if (
    canonicalizeEmailForAbuse(input.referrerEmail)
    === canonicalizeEmailForAbuse(input.refereeEmail)
  ) {
    return { outcome: "reject", reason: "CANONICAL_EMAIL_MATCH" };
  }
  if (input.hasReverseReferral) {
    return { outcome: "reject", reason: "CIRCULAR_REFERRAL" };
  }
  if (input.recentSameIpCount >= input.ipVelocityLimit) {
    return { outcome: "hold_review", reason: "IP_VELOCITY_EXCEEDED" };
  }
  return { outcome: "allow" };
}
