import { createHash } from "node:crypto";

export const CacheTag = {
  plans: "plans",
  aiModels: "ai-models",
  aiProviders: "ai-providers",
  aiProvider: (provider: string) => `ai-provider:${provider.trim().toLowerCase()}`,
  supportSettings: "support-settings",
  globalTemplates: "templates:global",
  templateLibrary: "templateLibrary",
  portfolioCreator: (slug: string) => `portfolio:creator:${slug.trim().toLowerCase()}`,
  portfolioEntry: (creatorSlug: string, projectSlug: string) =>
    `portfolio:entry:${creatorSlug.trim().toLowerCase()}:${projectSlug.trim().toLowerCase()}`,
  universeAnalytics: (universeId: string) => `universe:${universeId.trim()}:analytics`,
} as const;

export function buildCacheKey(prefix: string, ...parts: string[]): string {
  const cleanPrefix = prefix.replace(/:+$/, "");
  const cleanParts = parts
    .map((part) => part.replace(/^:+|:+$/g, ""))
    .filter((part) => part.length > 0);
  return [cleanPrefix, ...cleanParts].join(":");
}

export function hashCachePart(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex").slice(0, 20);
}
