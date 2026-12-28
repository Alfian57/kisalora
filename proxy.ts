import { and, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { hasLocale } from "next-intl";
import { authFlows } from "@/app/[locale]/(auth)/[flow]/flows";
import { getDatabase } from "@/db/client";
import { creatorProfiles } from "@/db/schema";
import { getErrorCopy } from "@/lib/error-copy";
import { homePath, routing } from "@/i18n/routing";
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
  "marketplace",
  "not-found-page",
  "onboarding",
  "privacy",
  "r",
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
    try {
      slug = decodeURIComponent(segments[2]).trim().toLowerCase();
    } catch {
      isHiddenCreatorProfile = true;
    }
    if (slug) {
      try {
        const [visible] = await getDatabase()
          .select({ id: creatorProfiles.id })
          .from(creatorProfiles)
          .where(and(eq(creatorProfiles.slug, slug), eq(creatorProfiles.isPublic, true)))
          .limit(1);
        isHiddenCreatorProfile = !visible;
      } catch {
        isHiddenCreatorProfile = false;
      }
    }
  }

  let response: NextResponse;
  if (isHiddenCreatorProfile && hasLocale(routing.locales, locale)) {
    const copy = getErrorCopy(locale, "404");
    response = new NextResponse(`<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${copy.statusLabel} · Kisalora</title><style>
      body{font:1rem system-ui,sans-serif;margin:0;background:#101714;color:#f5eedb;display:grid;min-height:100vh;place-items:center;padding:1rem;box-sizing:border-box}
      main{max-width:36rem;background:#18241e;border:1px solid #6e6848;border-radius:1rem;padding:clamp(1.5rem,5vw,3rem)} img{width:36px;height:36px;vertical-align:middle} a{color:#e9c571} h1{font-size:2rem} p{line-height:1.6}
      nav{display:flex;gap:1.5rem;flex-wrap:wrap}
      </style></head><body><main><img src="/brand/kisalora-emblem-transparent.png" alt=""> Kisalora <p>${copy.kicker}</p><h1>${copy.title}</h1><p>${copy.description}</p><nav><a href="/${locale}">${copy.primaryAction}</a><a href="/${locale}/support">${copy.secondaryAction}</a></nav></main></body></html>`, {
      status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" },
    });
  } else if (isUnknownSingleSegment) {
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = `/${locale}/not-found-page`;
    rewriteUrl.search = "";
    response = NextResponse.rewrite(rewriteUrl, { status: 404 });
    response.headers.set("Cache-Control", "private, no-store");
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
