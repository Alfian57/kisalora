import type { NextRequest } from "next/server";
import type { Locale } from "@/i18n/routing";
import { isOgVariant, type OgVariant } from "@/lib/seo";
import { renderKisaloraOgImage } from "./card";

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const locale: Locale = searchParams.get("locale") === "id" ? "id" : "en";
  const rawVariant = searchParams.get("variant");
  const variant: OgVariant = isOgVariant(rawVariant) ? rawVariant : "default";
  const title = searchParams.get("title");
  const subtitle = searchParams.get("subtitle");

  return renderKisaloraOgImage({
    locale,
    variant,
    title,
    subtitle,
    headers: {
      "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
