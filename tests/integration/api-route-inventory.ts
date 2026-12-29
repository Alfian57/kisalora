import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];
export const MUTATION_METHODS = new Set<string>(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Explicit allowlist of /api/v1 route handlers that do NOT use standard
 * authenticated user/admin cookie session auth.
 */
export const PUBLIC_OR_ALTERNATE_AUTH_ROUTES: Record<string, string> = {
  "GET app/api/v1/plans/route.ts": "public plan catalog",
  "GET app/api/v1/marketplace/route.ts": "public approved marketplace catalog",
  "POST app/api/v1/auth/email-verification/resend/route.ts": "continuation cookie auth (pre-verification)",
  "POST app/api/v1/auth/email-verification/verify/route.ts": "continuation cookie auth (pre-verification)",
  "POST app/api/v1/mcp/route.ts": "bearer MCP token auth",
  "GET app/api/v1/mcp/route.ts": "returns 405 Allow: POST, DELETE",
  "DELETE app/api/v1/mcp/route.ts": "bearer MCP token auth + origin check returning 204",
  "GET app/api/v1/support/chat/route.ts": "guest-accessible support chat",
  "POST app/api/v1/support/chat/route.ts": "guest-accessible support chat",
  "DELETE app/api/v1/support/chat/route.ts": "guest-accessible support chat",
  "GET app/api/v1/users/[id]/avatar/route.ts": "public for published creator profiles; private returns 404",
  "GET app/api/v1/public/portfolio/[slug]/[entrySlug]/media/[assetId]/route.ts": "public opt-in portfolio showcase media; unpublished returns 404",
  "HEAD app/api/v1/public/portfolio/[slug]/[entrySlug]/media/[assetId]/route.ts": "public opt-in portfolio showcase media; unpublished returns 404",
  "POST app/api/v1/referrals/stash/route.ts": "pre-signup referral code cookie stash for OAuth redirects",
};

export type DiscoveredRouteFile = { abs: string; rel: string };

export function discoverApiV1RouteFiles(): DiscoveredRouteFile[] {
  const results: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "route.ts") results.push(full);
    }
  };
  walk(resolve(process.cwd(), "app/api/v1"));
  return results
    .sort()
    .map((abs) => ({ abs, rel: relative(process.cwd(), abs).replaceAll("\\", "/") }));
}

export function buildRouteParams(relPath: string, overrides: Record<string, string> = {}): Record<string, string> {
  const params: Record<string, string> = {};
  for (const match of relPath.matchAll(/\[([^\]]+)\]/g)) {
    const name = match[1]!;
    if (name in overrides) params[name] = overrides[name]!;
    else if (name === "code") params[name] = "image-draft";
    else if (name === "slug") params[name] = "nonexistent-slug";
    else params[name] = randomUUID();
  }
  return params;
}

export function buildRouteUrlPath(relPath: string, params: Record<string, string>): string {
  return relPath
    .replace(/^app/, "")
    .replace(/\/route\.ts$/, "")
    .replace(/\[([^\]]+)\]/g, (_, name: string) => params[name] ?? randomUUID());
}
