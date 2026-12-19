import { notFound, permanentRedirect } from "next/navigation";
import { hasLocale } from "next-intl";
import { homePath, routing } from "@/i18n/routing";

export async function GET(_request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  permanentRedirect(`${homePath(locale)}#pricing`);
}
