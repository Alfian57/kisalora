import { notFound } from "next/navigation";
import { locale as routeLocale } from "next/root-params";
import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import type { Messages } from "next-intl";
import { routing, type Locale } from "./routing";

const loadMessages: Record<Locale, () => Promise<Messages>> = {
  en: async () => ({
    ...(await import("@/messages/en.json")).default,
    hub: (await import("@/messages/hub-en.json")).default,
    editor: (await import("@/messages/editor-en.json")).default,
    production: (await import("@/messages/creative-en.json")).default,
  }),
  id: async () => ({
    ...(await import("@/messages/id.json")).default,
    hub: (await import("@/messages/hub-id.json")).default,
    editor: (await import("@/messages/editor-id.json")).default,
    production: (await import("@/messages/creative-id.json")).default,
  }),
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
