import { createHash } from "node:crypto";
import { isIP } from "node:net";

function normalizeIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const candidate = raw.trim().replace(/^\[|\]$/g, "");
  if (!candidate || candidate.length > 64) return null;
  return isIP(candidate) !== 0 ? candidate : null;
}

function isProxyTrusted(): boolean {
  if (process.env.TRUST_PROXY_HEADERS === "false") return false;
  if (process.env.TRUST_PROXY_HEADERS === "true") return true;
  return process.env.NODE_ENV === "production";
}

/**
 * Extracts client IP safely without falling back to spoofable client-supplied X-Forwarded-For chains.
 * Behind Cloudflare + Nginx, Nginx overwrites X-Real-IP using real_ip_header CF-Connecting-IP.
 */
export function extractClientIp(headers: Headers): string {
  if (isProxyTrusted()) {
    const cfIp = normalizeIp(headers.get("cf-connecting-ip"));
    if (cfIp) return cfIp;
    const realIp = normalizeIp(headers.get("x-real-ip"));
    if (realIp) return realIp;
  } else {
    // Local dev/test harness: accept x-real-ip when explicitly set by test fixtures,
    // never blindly trust spoofable multi-hop x-forwarded-for chains.
    const realIp = normalizeIp(headers.get("x-real-ip"));
    if (realIp) return realIp;
  }
  return "127.0.0.1";
}

export const resolveClientIp = extractClientIp;

export function hashClientIp(ip: string, scope = "kisalora-ip"): string {
  const secret = process.env.BETTER_AUTH_SECRET?.trim() || "kisalora-local-ip-salt";
  return createHash("sha256").update(`${scope}:${secret}:${ip}`).digest("hex").slice(0, 32);
}

export function extractHashedClientIp(headers: Headers, scope = "kisalora-ip"): string {
  return hashClientIp(extractClientIp(headers), scope);
}
