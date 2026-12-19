export const USD_TO_IDR_RATE = 17_000;

export type DisplayCurrency = "USD" | "IDR";

export function displayCurrencyForLocale(locale: string): DisplayCurrency {
  return locale === "id" ? "IDR" : "USD";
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
