import { hasLocale } from "next-intl";
import { getLocale } from "next-intl/server";
import { ErrorScreen } from "@/app/_components/error-screen";
import { homePath, routing, type Locale } from "@/i18n/routing";

async function resolveLocale(): Promise<Locale> {
  try {
    const candidate = await getLocale();
    return hasLocale(routing.locales, candidate) ? candidate : routing.defaultLocale;
  } catch {
    return routing.defaultLocale;
  }
}

export default async function LocaleUnauthorized() {
  const locale = await resolveLocale();
  const home = homePath(locale);

  return (
    <ErrorScreen
      code="401"
      locale={locale}
      primaryHref={`${home}/sign-in`}
      secondaryHref={home}
      titleId="unauthorized-title"
    />
  );
}
