import { and, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { hasLocale } from "next-intl";
import { authFlows } from "@/app/[locale]/(auth)/[flow]/flows";
import { getDatabase } from "@/db/client";
import { creatorProfiles } from "@/db/schema";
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
    secure: request.nextUrl.protocol === "https:",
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
  const isUnknownSingleSegment =
    hasLocale(routing.locales, locale) &&
    segments.length === 2 &&
    !validLocaleRootSegments.has(segments[1]);

  // Under Next.js 16 Cache Components (PPR), dynamic notFound() streams after a 200 shell.
  // Checking public creator visibility here guarantees a real HTTP 404 for private/missing slugs.
  let isHiddenCreatorProfile = false;
  if (
    hasLocale(routing.locales, locale)
    && segments.length === 3
    && segments[1] === "creators"
    && process.env.DATABASE_URL
  ) {
    const slug = decodeURIComponent(segments[2]).trim().toLowerCase();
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

  let response: NextResponse;
  if (isUnknownSingleSegment || isHiddenCreatorProfile) {
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = `/${locale}/not-found-page`;
    rewriteUrl.search = "";
    response = NextResponse.rewrite(rewriteUrl);
  } else {
    response = NextResponse.next();
  }

  attachReferralCookie(request, response);

  if (hasLocale(routing.locales, locale) && preferredLocale !== locale) {
    response.cookies.set(localeCookie, locale, {
      httpOnly: true,
      maxAge: 60 * 60 * 24 * 365,
      path: "/",
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
    });
  }

  return response;
}

export const config = {
  matcher: ["/", "/en/:path*", "/id/:path*"],
};
