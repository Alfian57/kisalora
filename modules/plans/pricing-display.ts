export const USD_TO_IDR_RATE = 18_400;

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

/**
 * Curated psychological Indonesian Rupiah display anchors for canonical USD price points
 * (based on Dec 2026 BI JISDOR ~Rp18,400/USD; checkout settles authoritatively in USD).
 */
const PSYCHOLOGICAL_IDR_BY_USD_CENTS: Readonly<Record<number, number>> = {
  0: 0,
  999: 185_000,
  1299: 239_000,
  2399: 439_000,
  2799: 515_000,
  2999: 549_000,
  5999: 1_099_000,
  6399: 1_179_000,
  7999: 1_469_000,
  11988: 2_219_000,
  12999: 2_389_000,
  28788: 5_269_000,
  76788: 14_129_000,
};

export function psychologicalIdrAmount(priceCents: number): number {
  if (priceCents <= 0) return 0;
  const exact = PSYCHOLOGICAL_IDR_BY_USD_CENTS[priceCents];
  if (exact !== undefined) return exact;
  const raw = (priceCents / 100) * USD_TO_IDR_RATE;
  if (raw < 10_000) return Math.round(raw / 500) * 500;
  if (raw < 100_000) return Math.round(raw / 1_000) * 1_000;
  // Round to attractive psychological ending (e.g., 189.000, 239.000, 549.000)
  const nearestTenK = Math.round(raw / 10_000) * 10_000;
  return Math.max(1_000, nearestTenK - 1_000);
}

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
  const converted = currency === "IDR"
    ? psychologicalIdrAmount(priceCents)
    : spec.fractionDigits === 0
      ? Math.round(usd * spec.rate)
      : Number((usd * spec.rate).toFixed(2));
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
      amount: psychologicalIdrAmount(priceCents),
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

export function formatExportDuration(seconds: number | null | undefined, locale: string) {
  if (seconds === null || seconds === undefined || seconds <= 0) {
    return locale.toLowerCase().startsWith("id") ? "Durasi bebas" : "Unlimited duration";
  }
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;
  const format = (value: number, unit: "minute" | "second") =>
    new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "long" }).format(value);
  return [minutes ? format(minutes, "minute") : "", remaining || !minutes ? format(remaining, "second") : ""].filter(Boolean).join(" ");
}

/**
 * Translates raw AI credit quotas into concrete production output estimates
 * grounded in verified active catalog rates (7 cr 2K sheet/frame, 29 cr 4s draft clip).
 */
export function estimatePlanOutputSummary(
  credits: number,
  creditPeriod: "once" | "month",
  locale: string,
): string {
  const isId = locale.toLowerCase().startsWith("id");
  const safeCredits = Math.max(0, Math.floor(credits));
  if (creditPeriod === "once") {
    return isId
      ? "1 lembar karakter + 1 storyboard 4-shot + 1 klip 4 dtk"
      : "1 character sheet + 1 storyboard sheet + 1× 4s clip";
  }
  const sheets = Math.floor(safeCredits / 7);
  const draftClips = Math.floor(safeCredits / 29);
  const episodes = Math.max(1, Math.floor(safeCredits / 320));
  return isId
    ? `≈ ${sheets.toLocaleString("id-ID")} sheet 2K atau ${draftClips.toLocaleString("id-ID")} klip draf (~${episodes} episode)`
    : `≈ ${sheets.toLocaleString("en-US")} 2K sheets or ${draftClips.toLocaleString("en-US")} draft clips (~${episodes} episodes)`;
}
