export const USD_TO_IDR_RATE = 17_000;

export const supportedDisplayCurrencies = ["USD", "IDR", "EUR", "GBP", "SGD", "MYR"] as const;
export type DisplayCurrency = (typeof supportedDisplayCurrencies)[number];

export const DISPLAY_FX_RATES: Readonly<Record<DisplayCurrency, { rate: number; fractionDigits: number }>> = {
  USD: { rate: 1, fractionDigits: 2 },
  IDR: { rate: USD_TO_IDR_RATE, fractionDigits: 0 },
  EUR: { rate: 0.92, fractionDigits: 2 },
  GBP: { rate: 0.79, fractionDigits: 2 },
  SGD: { rate: 1.34, fractionDigits: 2 },
  MYR: { rate: 4.45, fractionDigits: 2 },
};

export function displayCurrencyForLocale(locale: string): DisplayCurrency {
  return locale === "id" ? "IDR" : "USD";
}

export function formatRegionalPrice(
  priceCents: number,
  currency: DisplayCurrency,
  locale: string,
): { amount: number; currency: DisplayCurrency; formatted: string } {
  const usd = priceCents / 100;
  const spec = DISPLAY_FX_RATES[currency] ?? DISPLAY_FX_RATES.USD;
  const converted = spec.fractionDigits === 0 ? Math.round(usd * spec.rate) : Number((usd * spec.rate).toFixed(2));
  const formatted = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    currencyDisplay: currency === "USD" ? "code" : "symbol",
    minimumFractionDigits: spec.fractionDigits === 0 ? 0 : (converted % 1 === 0 ? 0 : 2),
    maximumFractionDigits: spec.fractionDigits,
  }).format(converted);
  return { amount: converted, currency, formatted };
}

export function localizedPrice(priceCents: number, locale: string) {
  const currency = displayCurrencyForLocale(locale);
  const usd = priceCents / 100;

  if (currency === "IDR") {
    return {
      amount: Math.round(usd * USD_TO_IDR_RATE),
      currency,
      prefix: "Rp" as const,
      options: {
        style: "currency" as const,
        currency: "IDR",
        currencyDisplay: "symbol" as const,
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      },
      numberOptions: {
        maximumFractionDigits: 0,
      },
    };
  }

  return {
    amount: usd,
    currency,
    prefix: "USD" as const,
    options: {
      style: "currency" as const,
      currency: "USD",
      currencyDisplay: "code" as const,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    },
    numberOptions: {
      maximumFractionDigits: 2,
    },
  };
}

export function formatExportDuration(seconds: number, locale: string) {
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;
  const format = (value: number, unit: "minute" | "second") =>
    new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "long" }).format(value);
  return [minutes ? format(minutes, "minute") : "", remaining || !minutes ? format(remaining, "second") : ""].filter(Boolean).join(" ");
}
