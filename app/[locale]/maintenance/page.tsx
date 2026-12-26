import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { ErrorScreen } from "@/app/_components/error-screen";
import { homePath, routing, type Locale } from "@/i18n/routing";

export const metadata: Metadata = {
  title: "503 · Maintenance",
  robots: { index: false, follow: false },
};

export default async function MaintenancePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: raw } = await params;
  const locale: Locale = hasLocale(routing.locales, raw) ? raw : routing.defaultLocale;
  const home = homePath(locale);

  return (
    <ErrorScreen
      code="503"
      locale={locale}
      primaryHref={`${home}/studio`}
      secondaryHref={home}
      titleId="maintenance-title"
    />
  );
}
