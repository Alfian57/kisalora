import { and, eq, isNull } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { hasLocale } from "next-intl";
import { authFlows } from "@/app/[locale]/(auth)/[flow]/flows";
import { getDatabase } from "@/db/client";
import { creatorProfiles, portfolioEntries, universes, user } from "@/db/schema";
import { getErrorCopy } from "@/lib/error-copy";
import { homePath, routing } from "@/i18n/routing";
import { notActivelyBanned } from "@/modules/account/ban-predicate";
import {
  encodeReferralCookie,
  REFERRAL_COOKIE_MAX_AGE_SECONDS,
  REFERRAL_COOKIE_NAME,
} from "@/modules/referral/cookie";

const localeCookie = "NEXT_LOCALE";
const validLocaleRootSegments = new Set<string>([
  "about",
  "acceptable-use",
  "admin",
  "creators",
  "invitations",
  "maintenance",
  "not-found-page",
  "onboarding",
  "privacy",
  "r",
  "refund-policy",
  "studio",
  "support",
  "terms",
  ...authFlows,
]);

function isSecureCookieOrigin(request: NextRequest): boolean {
  const appUrl = process.env.APP_URL?.trim() ?? "";
  if (appUrl.startsWith("https://")) return true;
  if (appUrl.startsWith("http://")) return false;
  return request.nextUrl.protocol === "https:";
}

function attachReferralCookie(request: NextRequest, response: NextResponse) {
  const refParam = request.nextUrl.searchParams.get("ref");
  if (!refParam) return;
  const encoded = encodeReferralCookie(refParam);
  if (!encoded) return;
  response.cookies.set(REFERRAL_COOKIE_NAME, encoded, {
    httpOnly: true,
    maxAge: REFERRAL_COOKIE_MAX_AGE_SECONDS,
    path: "/",
    sameSite: "lax",
    secure: isSecureCookieOrigin(request),
  });
}

export async function proxy(request: NextRequest) {
  const preferredLocale = request.cookies.get(localeCookie)?.value;

  if (request.nextUrl.pathname === "/") {
    const locale = hasLocale(routing.locales, preferredLocale)
      ? preferredLocale
      : routing.defaultLocale;
    const destination = request.nextUrl.clone();
    destination.pathname = homePath(locale);

    const response = NextResponse.redirect(destination);
    response.headers.set("Cache-Control", "private, no-store");
    attachReferralCookie(request, response);
    return response;
  }

  const segments = request.nextUrl.pathname.split("/").filter(Boolean);
  const locale = segments[0];
  if (hasLocale(routing.locales, locale) && segments.length === 2 && segments[1] === "pricing") {
    const destination = request.nextUrl.clone();
    destination.pathname = homePath(locale);
    destination.hash = "pricing";
    return NextResponse.redirect(destination);
  }
  const isUnknownSingleSegment =
    hasLocale(routing.locales, locale) &&
    segments.length === 2 &&
    !validLocaleRootSegments.has(segments[1]);

  // Under Next.js 16 Cache Components (PPR), dynamic notFound() streams after a 200 shell.
  // Checking public creator visibility here guarantees a real HTTP 404 for private/missing slugs.
  let isHiddenCreatorProfile = false;
  if (
    hasLocale(routing.locales, locale)
    && (segments.length === 3 || segments.length === 4)
    && segments[1] === "creators"
    && process.env.DATABASE_URL
  ) {
    let slug: string | null = null;
    let projectSlug: string | null = null;
    try {
      slug = decodeURIComponent(segments[2]).trim().toLowerCase();
      if (segments.length === 4) {
        projectSlug = decodeURIComponent(segments[3]).trim().toLowerCase();
        if (!projectSlug) isHiddenCreatorProfile = true;
      }
    } catch {
      isHiddenCreatorProfile = true;
    }
    if (slug && !isHiddenCreatorProfile) {
      try {
        const db = getDatabase();
        const [visible] = projectSlug
          ? await db
              .select({ id: portfolioEntries.id })
              .from(portfolioEntries)
              .innerJoin(creatorProfiles, eq(portfolioEntries.profileId, creatorProfiles.id))
              .innerJoin(universes, eq(portfolioEntries.universeId, universes.id))
              .leftJoin(user, eq(user.id, creatorProfiles.ownerUserId))
              .where(and(
                eq(creatorProfiles.slug, slug),
                eq(creatorProfiles.isPublic, true),
                eq(portfolioEntries.slug, projectSlug),
                eq(portfolioEntries.published, true),
                isNull(universes.deletedAt),
                isNull(universes.archivedAt),
                isNull(user.deletedAt),
                notActivelyBanned(creatorProfiles.ownerUserId),
              ))
              .limit(1)
          : await db
              .select({ id: creatorProfiles.id })
              .from(creatorProfiles)
              .leftJoin(user, eq(user.id, creatorProfiles.ownerUserId))
              .where(and(
                eq(creatorProfiles.slug, slug),
                eq(creatorProfiles.isPublic, true),
                isNull(user.deletedAt),
                notActivelyBanned(creatorProfiles.ownerUserId),
              ))
              .limit(1);
        isHiddenCreatorProfile = !visible;
      } catch {
        isHiddenCreatorProfile = false;
      }
    }
  }

  // An explicit 404 response also avoids the streamed 200 status on unknown locale routes.
  let response: NextResponse;
  if ((isHiddenCreatorProfile || isUnknownSingleSegment) && hasLocale(routing.locales, locale)) {
    const copy = getErrorCopy(locale, "404");
    response = new NextResponse(`<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${copy.statusLabel} · Kisalora</title><style>
      *{box-sizing:border-box}body{font:1rem system-ui,sans-serif;margin:0;background:radial-gradient(ellipse at 12% 48%,rgb(34 64 49 / .36),transparent 57%),radial-gradient(ellipse at 96% 100%,rgb(223 190 120 / .05),transparent 48%),#111415;color:#f1efe7}
      main{min-height:100dvh;display:grid;grid-template-rows:auto 1fr auto;gap:2rem;padding:clamp(1.5rem,5vw,4rem) clamp(1.5rem,7vw,7rem)}
      header,section,footer{width:min(100%,72rem);margin-inline:auto}header a{display:inline-flex;align-items:center;gap:.6rem;color:#f1efe7;font:600 1.7rem Georgia,serif;text-decoration:none}img{width:34px;height:34px}
      section{align-self:center;display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);align-items:center;gap:clamp(2rem,6vw,6rem);padding-block:3rem}
      .number{margin:0;text-align:center;font:500 clamp(7rem,18vw,17rem)/.85 Georgia,serif;font-variant-numeric:oldstyle-nums;letter-spacing:-.065em;color:#dfbe78}
      .details{display:grid;gap:1.4rem;padding-inline-start:clamp(1.5rem,4vw,4rem);border-inline-start:1px solid #dfbe7833}h1{margin:0;max-width:18ch;font-size:clamp(2rem,4vw,3.25rem);line-height:1.14;letter-spacing:-.045em}p{margin:0;line-height:1.75;color:#a9b2b4;max-width:46ch}
      nav{display:flex;gap:.7rem 1.2rem;flex-wrap:wrap;align-items:center}nav a{font-size:.875rem;font-weight:650;color:#a9b2b4;text-decoration:none;display:inline-flex;align-items:center;min-height:2.8rem}nav a:first-child{padding:.7rem 1.1rem;border-radius:.5rem;background:#dfbe78;color:#111415}footer a{font-size:.8rem;color:#a9b2b4;text-decoration:none}a:focus-visible{outline:2px solid #dfbe78;outline-offset:4px}
      @media(max-width:760px){section{grid-template-columns:minmax(0,1fr);gap:2rem;padding-block:1.5rem}.number{text-align:start;font-size:clamp(7rem,30vw,11rem)}.details{border:0;padding-inline-start:0}}
      </style></head><body><main><header><a href="/${locale}"><img src="/brand/kisalora-emblem-transparent.png" alt="">Kisalora</a></header><section aria-labelledby="not-found-title"><p class="number">404</p><div class="details"><h1 id="not-found-title">${copy.title}</h1><p>${copy.description}</p><nav><a href="/${locale}">${copy.primaryAction} →</a><a href="/${locale}/support">${copy.secondaryAction}</a><a href="/${locale}/studio">${copy.studioAction}</a></nav></div></section><footer></footer></main></body></html>`, {
      status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" },
    });
  } else {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.delete("x-kisalora-studio-destination");
    if (hasLocale(routing.locales, locale) && segments[1] === "studio") {
      requestHeaders.set("x-kisalora-studio-destination", request.nextUrl.pathname + request.nextUrl.search);
    }
    response = segments[1] === "studio" || request.headers.has("x-kisalora-studio-destination")
      ? NextResponse.next({ request: { headers: requestHeaders } }) : NextResponse.next();
  }

  attachReferralCookie(request, response);

  if (hasLocale(routing.locales, locale) && preferredLocale !== locale) {
    response.cookies.set(localeCookie, locale, {
      httpOnly: true,
      maxAge: 60 * 60 * 24 * 365,
      path: "/",
      sameSite: "lax",
      secure: isSecureCookieOrigin(request),
    });
  }

  return response;
}

export const config = {
  matcher: ["/", "/en/:path*", "/id/:path*"],
};
