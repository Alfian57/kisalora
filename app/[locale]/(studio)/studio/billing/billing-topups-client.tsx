"use client";

import { useBrowseUrl } from "@/app/browse-url";
import type messages from "@/messages/en.json";
import type { topUpCodes } from "@/modules/billing/contracts";
import {
  displayCurrencyForLocale,
  formatRegionalPrice,
  supportedDisplayCurrencies,
} from "@/modules/plans/pricing-display";
import { CheckoutButton } from "./billing-actions";
import css from "./billing.module.css";

export interface StudioBillingTopUpCard {
  code: (typeof topUpCodes)[number];
  name: string;
  priceCents: number;
  creditsLabel: string;
}

export function BillingTopUpsClient({
  packs,
  copy,
  locale,
  simulation,
}: {
  packs: StudioBillingTopUpCard[];
  copy: typeof messages.billing;
  locale: string;
  simulation: boolean;
}) {
  const { params } = useBrowseUrl();
  const currency = supportedDisplayCurrencies.find((code) => code === params.get("currency")) ?? displayCurrencyForLocale(locale);

  return (
    <div className={css.packGrid}>
      {packs.map((pack) => {
        const displayPrice = formatRegionalPrice(pack.priceCents, currency, locale).formatted;
        return (
          <article className={css.packCard} key={pack.code}>
            <header className={css.planHeader}>
              <h3>{pack.name}</h3>
              <div className={css.planPriceBlock}>
                <div className={css.planPriceLine}>
                  <span className={css.packPrice}>{displayPrice}</span>
                </div>
                <div className={css.planSubLine}>
                  <span className={css.planCredits}>{pack.creditsLabel}</span>
                  {currency !== "USD" && (
                    <>
                      <span className={css.planSubDot} aria-hidden="true">·</span>
                      <span className={css.planUsdQuiet}>${(pack.priceCents / 100).toFixed(2)} USD</span>
                    </>
                  )}
                </div>
              </div>
            </header>
            <div className={css.planFooter}>
              <CheckoutButton
                copy={copy}
                locale={locale}
                input={{ kind: "topup", code: pack.code }}
                label={simulation ? copy.startCheckout : copy.providerCheckout}
                variant="secondary"
              />
            </div>
          </article>
        );
      })}
    </div>
  );
}
