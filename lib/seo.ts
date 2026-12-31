import { createElement } from "react";
import type { Metadata, MetadataRoute } from "next";
import type { Locale } from "@/i18n/routing";

export const CANONICAL_PRODUCTION_ORIGIN = "https://kisalora.studio";
const DEVELOPMENT_FALLBACK_ORIGIN = "http://127.0.0.1:3000";

export const OG_VARIANTS = ["home", "about", "support", "legal", "creator", "default"] as const;
export type OgVariant = (typeof OG_VARIANTS)[number];

export function isOgVariant(value: string | null | undefined): value is OgVariant {
  return typeof value === "string" && (OG_VARIANTS as readonly string[]).includes(value);
}

function parseHttpOrigin(candidate: string | undefined): string | null {
  const trimmed = candidate?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname || parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getSiteOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const configured =
    parseHttpOrigin(env.APP_URL) ?? parseHttpOrigin(env.NEXT_PUBLIC_SITE_URL);
  if (configured) return configured;
  return env.NODE_ENV === "production"
    ? CANONICAL_PRODUCTION_ORIGIN
    : DEVELOPMENT_FALLBACK_ORIGIN;
}

export function normalizeSeoPath(path = ""): string {
  const trimmed = path.trim();
  if (!trimmed || trimmed === "/") return "";
  const withLeadingSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeadingSlash.replace(/\/+$/, "");
}

export function buildAlternates(
  locale: Locale,
  path = "",
): NonNullable<Metadata["alternates"]> {
  const normalized = normalizeSeoPath(path);
  return {
    canonical: `/${locale}${normalized}`,
    languages: {
      en: `/en${normalized}`,
      id: `/id${normalized}`,
      "x-default": `/en${normalized}`,
    },
  };
}

export function sanitizeOgText(
  value: string | null | undefined,
  maxLength: number,
  fallback: string,
): string {
  if (!value) return fallback;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

export function buildOgImageUrl({
  locale,
  variant = "home",
  title,
  subtitle,
}: {
  locale: Locale;
  variant?: OgVariant;
  title?: string;
  subtitle?: string;
}): string {
  const params = new URLSearchParams();
  params.set("locale", locale);
  params.set("variant", variant);
  if (title?.trim()) {
    params.set("title", sanitizeOgText(title, 100, "Kisalora"));
  }
  if (subtitle?.trim()) {
    params.set("subtitle", sanitizeOgText(subtitle, 160, ""));
  }
  return `/og?${params.toString()}`;
}

export type SocialMetadataInput = {
  locale: Locale;
  path?: string;
  title: string;
  description: string;
  variant?: OgVariant;
  type?: "website" | "profile";
  ogTitle?: string;
  ogSubtitle?: string;
  imageAlt?: string;
  username?: string;
};

export function buildSocialMetadata({
  locale,
  path = "",
  title,
  description,
  variant = "home",
  type = "website",
  ogTitle,
  ogSubtitle,
  imageAlt,
  username,
}: SocialMetadataInput): Pick<Metadata, "openGraph" | "twitter"> {
  const normalized = normalizeSeoPath(path);
  const url = `/${locale}${normalized}`;
  const ogLocale = locale === "id" ? "id_ID" : "en_US";
  const alternateLocale = locale === "id" ? ["en_US"] : ["id_ID"];
  const alt = imageAlt ?? (title.includes("Kisalora") ? title : `${title} · Kisalora`);
  const imageUrl = buildOgImageUrl({
    locale,
    variant,
    title: ogTitle ?? title,
    subtitle: ogSubtitle ?? description,
  });

  const sharedOpenGraph = {
    siteName: "Kisalora",
    locale: ogLocale,
    alternateLocale,
    url,
    title,
    description,
    images: [
      {
        url: imageUrl,
        width: 1200,
        height: 630,
        alt,
        type: "image/png",
      },
    ],
  };

  const openGraph: NonNullable<Metadata["openGraph"]> =
    type === "profile"
      ? {
          ...sharedOpenGraph,
          type: "profile",
          ...(username ? { username } : {}),
        }
      : {
          ...sharedOpenGraph,
          type: "website",
        };

  return {
    openGraph,
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [{ url: imageUrl, alt }],
    },
  };
}

export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return createElement("script", {
    type: "application/ld+json",
    dangerouslySetInnerHTML: { __html: serializeJsonLd(data) },
  });
}

export const STATIC_MARKETING_PATHS = [
  "",
  "/about",
  "/support",
  "/privacy",
  "/terms",
  "/refund-policy",
  "/acceptable-use",
] as const;

export const ROBOTS_DISALLOW_PATHS = [
  "/api/",
  "/healthz",
  "/readyz",
  "/en/studio",
  "/id/studio",
  "/en/onboarding",
  "/id/onboarding",
  "/en/admin",
  "/id/admin",
  "/en/invitations/",
  "/id/invitations/",
  "/en/sign-in",
  "/id/sign-in",
  "/en/sign-up",
  "/id/sign-up",
  "/en/verify-email",
  "/id/verify-email",
  "/en/forgot-password",
  "/id/forgot-password",
  "/en/reset-password",
  "/id/reset-password",
  "/en/account-banned",
  "/id/account-banned",
] as const;

export function buildPublicRobots(
  kisaloraEnv: string | undefined = process.env.KISALORA_ENV,
): NonNullable<Metadata["robots"]> {
  if (kisaloraEnv?.trim().toLowerCase() === "staging") {
    return {
      index: false,
      follow: false,
      googleBot: {
        index: false,
        follow: false,
      },
    };
  }
  return {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  };
}

export function buildRobotsConfig(
  origin: string,
  kisaloraEnv?: string,
): MetadataRoute.Robots {
  if (kisaloraEnv?.trim().toLowerCase() === "staging") {
    return {
      rules: {
        userAgent: "*",
        disallow: "/",
      },
    };
  }

  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [...ROBOTS_DISALLOW_PATHS],
    },
    sitemap: `${origin}/sitemap.xml`,
  };
}

type LocaleSeoCopy = {
  keywords: string[];
  ogDefaultTitle: string;
  ogDefaultSubtitle: string;
  ogBrandTagline: string;
  ogVariantLabels: Record<OgVariant, string>;
  breadcrumbHome: string;
  breadcrumbCreators: string;
  creatorFallbackTitle: string;
  creatorFallbackDescription: (displayName: string, entryCount: number) => string;
  softwareOfferName: string;
  softwareFeatureList: string[];
  notFound: {
    kicker: string;
    title: string;
    description: string;
    homeAction: string;
    supportAction: string;
  };
};

export const SEO_COPY: Record<Locale, LocaleSeoCopy> = {
  en: {
    keywords: [
      "Kisalora",
      "consistent character AI video",
      "faceless AI storytelling",
      "AI series studio",
      "AI video generator",
      "character consistency",
      "storyboard contact sheet",
      "episodic AI video",
      "multi-track video editor",
      "AI auto captions",
    ],
    ogDefaultTitle: "Consistent-Character AI Video Studio for Serial Storytellers",
    ogDefaultSubtitle:
      "Lock character sheets once, preview 4–6 shots on one 7-credit sheet, and produce consistent episodes faster.",
    ogBrandTagline: "AI Series Production Studio",
    ogVariantLabels: {
      home: "CREATIVE UNIVERSE STUDIO",
      about: "ABOUT KISALORA",
      support: "STUDIO SUPPORT",
      legal: "POLICIES & TRUST",
      creator: "CREATOR PORTFOLIO",
      default: "CREATIVE UNIVERSE STUDIO",
    },
    breadcrumbHome: "Home",
    breadcrumbCreators: "Creators",
    creatorFallbackTitle: "Creator portfolio",
    creatorFallbackDescription: (displayName, entryCount) =>
      entryCount > 0
        ? `Explore ${displayName}’s public creator portfolio and ${entryCount} published creative universe ${entryCount === 1 ? "preview" : "previews"} on Kisalora.`
        : `Explore ${displayName}’s public creator portfolio on Kisalora.`,
    softwareOfferName: "Explorer (Free)",
    softwareFeatureList: [
      "Multi-genre customizable creative universes, characters, and world codex",
      "Reusable character and location reference kits across scenes and episodes",
      "Scene-by-scene storyboards, dialogue scripting, and shot direction",
      "AI image, video, voice generation, and paid-plan AI auto captions",
      "Multi-track video timeline editor with effects, grading, and MP4 exports",
    ],
    notFound: {
      kicker: "404 · Page not found",
      title: "This scene doesn’t exist yet.",
      description:
        "The page or creator portfolio you requested could not be found, or it may have been set to private.",
      homeAction: "Return to Kisalora",
      supportAction: "Visit support",
    },
  },
  id: {
    keywords: [
      "Kisalora",
      "generator video AI",
      "video AI cerita panjang",
      "studio serial AI",
      "konsistensi karakter",
      "studio storyboard",
      "studio semesta kreatif",
      "worldbuilding",
      "editor video multi-track",
      "subtitle otomatis AI",
    ],
    ogDefaultTitle: "Studio Video AI Karakter Konsisten untuk Kreator Serial",
    ogDefaultSubtitle:
      "Kunci lembar karakter sekali, pratinjau 4–6 shot di satu sheet 7 kredit, dan produksi serial lebih konsisten.",
    ogBrandTagline: "Studio Produksi Serial AI",
    ogVariantLabels: {
      home: "STUDIO SEMESTA KREATIF",
      about: "TENTANG KISALORA",
      support: "BANTUAN STUDIO",
      legal: "KEBIJAKAN & KEPERCAYAAN",
      creator: "PORTOFOLIO KREATOR",
      default: "STUDIO SEMESTA KREATIF",
    },
    breadcrumbHome: "Beranda",
    breadcrumbCreators: "Kreator",
    creatorFallbackTitle: "Portofolio kreator",
    creatorFallbackDescription: (displayName, entryCount) =>
      entryCount > 0
        ? `Jelajahi portofolio publik ${displayName} beserta ${entryCount} pratinjau semesta kreatif terbit di Kisalora.`
        : `Jelajahi portofolio kreator publik milik ${displayName} di Kisalora.`,
    softwareOfferName: "Explorer (Gratis)",
    softwareFeatureList: [
      "Semesta kreatif multi-genre yang dapat dikustomisasi untuk karakter dan kodex dunia",
      "Kit referensi karakter dan lokasi yang dapat dipakai ulang lintas adegan dan episode",
      "Storyboard per adegan, naskah dialog, dan pengarahan shot",
      "Generasi gambar, video, suara AI, dan auto-caption AI di paket berbayar",
      "Editor timeline video multi-track dengan efek, pewarnaan, dan ekspor MP4",
    ],
    notFound: {
      kicker: "404 · Halaman tidak ditemukan",
      title: "Adegan ini belum tersedia.",
      description:
        "Halaman atau portofolio kreator yang kamu cari tidak ditemukan, atau mungkin telah diubah menjadi privat.",
      homeAction: "Kembali ke Kisalora",
      supportAction: "Buka halaman bantuan",
    },
  },
};
