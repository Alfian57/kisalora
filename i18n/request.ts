import { notFound } from "next/navigation";
import { locale as routeLocale } from "next/root-params";
import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import type EnglishMessages from "@/messages/en.json";
import { routing, type Locale } from "./routing";

const loadMessages: Record<Locale, () => Promise<typeof EnglishMessages>> = {
  en: async () => (await import("@/messages/en.json")).default,
  id: async () => (await import("@/messages/id.json")).default,
};

export default getRequestConfig(async ({ locale }) => {
  const selectedLocale = locale ?? (await routeLocale());

  if (!hasLocale(routing.locales, selectedLocale)) {
    notFound();
  }

  return {
    locale: selectedLocale,
    messages: await loadMessages[selectedLocale](),
  };
});
