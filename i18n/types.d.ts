import type EnglishMessages from "@/messages/en.json";
import type HubMessages from "@/messages/hub-en.json";
import type EditorMessages from "@/messages/editor-en.json";
import type ProductionMessages from "@/messages/creative-en.json";
import type { Locale } from "./routing";

declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof EnglishMessages & {
      hub: typeof HubMessages;
      editor: typeof EditorMessages;
      production: typeof ProductionMessages;
    };
  }
}
