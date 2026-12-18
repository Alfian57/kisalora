import type EnglishMessages from "@/messages/en.json";
import type { Locale } from "./routing";

declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof EnglishMessages;
  }
}
