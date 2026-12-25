import { createTranslator } from "next-intl";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";

type QuantityMessages = typeof messages.admin.quantity;
export type AdminUnit = keyof QuantityMessages;

export function formatAdminQuantity(locale: Locale, messages: QuantityMessages) {
  const translate = createTranslator({ locale, messages });
  const unsigned = new Intl.NumberFormat(locale);
  const signed = new Intl.NumberFormat(locale, { signDisplay: "exceptZero" });

  return (unit: AdminUnit, count: number, showSign = false) =>
    translate(unit, { count, value: (showSign ? signed : unsigned).format(count) });
}

export function formatAdminStorage(locale: Locale) {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const units = ["B", "KB", "MB", "GB", "TB"] as const;

  return (bytes: number) => {
    const unit = bytes >= 1 ? Math.min(units.length - 1, Math.floor(Math.log10(bytes) / 3)) : 0;
    return `${number.format(bytes / 1_000 ** unit)}\u00a0${units[unit]}`;
  };
}
