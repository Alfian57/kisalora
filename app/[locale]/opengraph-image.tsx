import { hasLocale } from "next-intl";
import { routing } from "@/i18n/routing";
import { renderKisaloraOgImage } from "../og/card";

export const alt = "Kisalora — AI Video Generator for Long-Form Stories and Series";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const resolvedLocale = hasLocale(routing.locales, locale) ? locale : "en";
  return renderKisaloraOgImage({ locale: resolvedLocale, variant: "home" });
}
