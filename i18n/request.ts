import { notFound } from "next/navigation";
import { locale as routeLocale } from "next/root-params";
import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import type { Messages } from "next-intl";
import { APP_TIMEZONE } from "@/lib/time/jakarta";
import { routing, type Locale } from "./routing";

const loadMessages: Record<Locale, () => Promise<Messages>> = {
  en: async () => ({
    ...(await import("@/messages/en.json")).default,
    hub: (await import("@/messages/hub-en.json")).default,
    editor: (await import("@/messages/editor-en.json")).default,
    production: (await import("@/messages/creative-en.json")).default,
    relationships: (await import("@/messages/relationships-en.json")).default,
    persona: (await import("@/messages/persona-en.json")).default,
    templates: (await import("@/messages/templates-en.json")).default,
    places: (await import("@/messages/places-en.json")).default,
    worldDetails: (await import("@/messages/world-details-en.json")).default,
    analytics: (await import("@/messages/analytics-en.json")).default,
    aiStudio: (await import("@/messages/ai-studio-en.json")).default,
  }),
  id: async () => ({
    ...(await import("@/messages/id.json")).default,
    hub: (await import("@/messages/hub-id.json")).default,
    editor: (await import("@/messages/editor-id.json")).default,
    production: (await import("@/messages/creative-id.json")).default,
    relationships: (await import("@/messages/relationships-id.json")).default,
    persona: (await import("@/messages/persona-id.json")).default,
    templates: (await import("@/messages/templates-id.json")).default,
    places: (await import("@/messages/places-id.json")).default,
    worldDetails: (await import("@/messages/world-details-id.json")).default,
    analytics: (await import("@/messages/analytics-id.json")).default,
    aiStudio: (await import("@/messages/ai-studio-id.json")).default,
  }),
};

export default getRequestConfig(async ({ locale }) => {
  const selectedLocale = locale ?? (await routeLocale());

  if (!hasLocale(routing.locales, selectedLocale)) {
    notFound();
  }

  return {
    locale: selectedLocale,
    timeZone: APP_TIMEZONE,
    messages: await loadMessages[selectedLocale](),
  };
});
