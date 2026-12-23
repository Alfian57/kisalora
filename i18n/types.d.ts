import type EnglishMessages from "@/messages/en.json";
import type HubMessages from "@/messages/hub-en.json";
import type EditorMessages from "@/messages/editor-en.json";
import type ProductionMessages from "@/messages/creative-en.json";
import type RelationshipsMessages from "@/messages/relationships-en.json";
import type PersonaMessages from "@/messages/persona-en.json";
import type TemplatesMessages from "@/messages/templates-en.json";
import type PlacesMessages from "@/messages/places-en.json";
import type WorldDetailsMessages from "@/messages/world-details-en.json";
import type AnalyticsMessages from "@/messages/analytics-en.json";
import type AiStudioMessages from "@/messages/ai-studio-en.json";
import type { Locale } from "./routing";

declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof EnglishMessages & {
      hub: typeof HubMessages;
      editor: typeof EditorMessages;
      production: typeof ProductionMessages;
      relationships: typeof RelationshipsMessages;
      persona: typeof PersonaMessages;
      templates: typeof TemplatesMessages;
      places: typeof PlacesMessages;
      worldDetails: typeof WorldDetailsMessages;
      analytics: typeof AnalyticsMessages;
      aiStudio: typeof AiStudioMessages;
    };
  }
}
