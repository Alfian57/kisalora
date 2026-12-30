import { describe, expect, it } from "vitest";
import {
  CANONICAL_PRODUCTION_ORIGIN,
  buildAlternates,
  buildPublicRobots,
  buildRobotsConfig,
  buildSocialMetadata,
  getSiteOrigin,
  sanitizeOgText,
  serializeJsonLd,
} from "@/lib/seo";

describe("SEO utilities", () => {
  it("resolves site origin from APP_URL, NEXT_PUBLIC_SITE_URL, or canonical kisalora.studio in production", () => {
    expect(getSiteOrigin({ NODE_ENV: "production" })).toBe(CANONICAL_PRODUCTION_ORIGIN);
    expect(CANONICAL_PRODUCTION_ORIGIN).toBe("https://kisalora.studio");
    expect(getSiteOrigin({ NODE_ENV: "development" })).toBe("http://127.0.0.1:3000");
    expect(getSiteOrigin({ NODE_ENV: "production", APP_URL: "https://studio.kisalora.studio/extra" }))
      .toBe("https://studio.kisalora.studio");
    expect(getSiteOrigin({ NODE_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://kisalora.studio" }))
      .toBe("https://kisalora.studio");
    expect(getSiteOrigin({ NODE_ENV: "production", APP_URL: "javascript:alert(1)" }))
      .toBe("https://kisalora.studio");
  });

  it("builds canonical and hreflang alternates with x-default pointing to /en (never /)", () => {
    expect(buildAlternates("en", "")).toEqual({
      canonical: "/en",
      languages: { en: "/en", id: "/id", "x-default": "/en" },
    });
    expect(buildAlternates("id", "/about/")).toEqual({
      canonical: "/id/about",
      languages: { en: "/en/about", id: "/id/about", "x-default": "/en/about" },
    });
  });

  it("builds OpenGraph and Twitter cards with PNG /og image URLs", () => {
    const social = buildSocialMetadata({
      locale: "id",
      path: "/creators/elara",
      title: "Elara · Kisalora",
      description: "Public portfolio",
      variant: "creator",
      type: "profile",
      username: "elara",
    });
    expect(social.openGraph).toMatchObject({
      type: "profile",
      siteName: "Kisalora",
      locale: "id_ID",
      url: "/id/creators/elara",
    });
    expect(social.twitter).toMatchObject({
      card: "summary_large_image",
      title: "Elara · Kisalora",
    });
    const ogImages = social.openGraph?.images;
    expect(Array.isArray(ogImages) && ogImages.length === 1).toBe(true);
    const first = Array.isArray(ogImages) ? ogImages[0] : null;
    expect(typeof first === "object" && first !== null && "url" in first && String(first.url)).toContain("/og?");
  });

  it("escapes unsafe HTML characters in serialized JSON-LD", () => {
    const serialized = serializeJsonLd({
      name: "Test </script><script>alert(1)&",
    });
    expect(serialized).not.toContain("<");
    expect(serialized).not.toContain(">");
    expect(serialized).not.toContain("&");
    expect(serialized).toContain("\\u003c/script\\u003e");
  });

  it("blocks indexing in staging and disallows private paths in production robots.txt", () => {
    const staging = buildRobotsConfig("https://staging.kisalora.tech", "staging");
    expect(staging).toEqual({ rules: { userAgent: "*", disallow: "/" } });

    const prod = buildRobotsConfig("https://kisalora.tech", "production");
    expect(prod.sitemap).toBe("https://kisalora.tech/sitemap.xml");
    const rule = Array.isArray(prod.rules) ? prod.rules[0] : prod.rules;
    expect(rule?.allow).toBe("/");
    expect(rule?.disallow).toContain("/en/studio");
    expect(rule?.disallow).toContain("/id/admin");
    expect(rule?.disallow).toContain("/api/");
  });

  it("returns rich-preview robots directives in production and blocks indexing in staging", () => {
    expect(buildPublicRobots("production")).toMatchObject({
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        "max-image-preview": "large",
        "max-snippet": -1,
        "max-video-preview": -1,
      },
    });
    expect(buildPublicRobots("staging")).toMatchObject({
      index: false,
      follow: false,
      googleBot: { index: false, follow: false },
    });
  });

  it("sanitizes control characters and clamps OG text", () => {
    expect(sanitizeOgText("Hello\u0000\n  World", 8, "Fallback")).toBe("Hello W…");
    expect(sanitizeOgText("   ", 20, "Fallback")).toBe("Fallback");
  });
});
