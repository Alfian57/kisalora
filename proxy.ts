import { NextResponse, type NextRequest } from "next/server";
import { hasLocale } from "next-intl";
import { authFlows } from "@/app/[locale]/(auth)/[flow]/flows";
import { homePath, routing } from "@/i18n/routing";

const localeCookie = "NEXT_LOCALE";
const validLocaleRootSegments = new Set<string>([
  "about",
  "acceptable-use",
  "admin",
  "creators",
  "invitations",
  "privacy",
  "studio",
  "support",
  "terms",
  ...authFlows,
]);

export function proxy(request: NextRequest) {
  const preferredLocale = request.cookies.get(localeCookie)?.value;

  if (request.nextUrl.pathname === "/") {
    const locale = hasLocale(routing.locales, preferredLocale)
      ? preferredLocale
      : routing.defaultLocale;
    const destination = request.nextUrl.clone();
    destination.pathname = homePath(locale);

    const response = NextResponse.redirect(destination);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  const segments = request.nextUrl.pathname.split("/").filter(Boolean);
  const locale = segments[0];
  const isUnknownSingleSegment =
    hasLocale(routing.locales, locale) &&
    segments.length === 2 &&
    !validLocaleRootSegments.has(segments[1]);

  const response = isUnknownSingleSegment
    ? NextResponse.rewrite(new URL(`/${locale}/not-found-page`, request.url))
    : NextResponse.next();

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
