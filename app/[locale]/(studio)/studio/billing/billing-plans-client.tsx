"use client";

import { useBrowseUrl } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import type messages from "@/messages/en.json";
import { ANNUAL_DISCOUNT_PERCENT } from "@/modules/plans/catalog";
import {
  displayCurrencyForLocale,
  formatRegionalPrice,
  supportedDisplayCurrencies,
} from "@/modules/plans/pricing-display";
import type { paidPlans } from "@/modules/billing/contracts";
import { BillingAction, CheckoutButton } from "./billing-actions";
import { CurrencyDisplayBar } from "./currency-display-bar";
import css from "./billing.module.css";

export interface StudioBillingPlanCard {
  code: (typeof paidPlans)[number];
  name: string;
  description: string;
  kickerText: string;
  isCurrent: boolean;
  isScheduled: boolean;
  isRecommended: boolean;
  isSelected: boolean;
  monthlyPriceCents: number;
  annualMonthlyPriceCents: number;
  annualTotalPriceCents: number;
  perMonthLabel: string;
  creditsPerMonthLabel: string;
  specs: Array<{ label: string; value: string }>;
  perks: string[];
  canChangePlan: boolean;
  statusNote: string;
}

function usdReference(priceCents: number, suffix = "") {
  return `$${(priceCents / 100).toFixed(2)} USD${suffix}`;
}

export function BillingPlansClient({
  cards,
  copy,
  currencyCopy,
  locale,
  paid,
  simulation,
  currentInterval = null,
  scheduledBillingInterval = null,
  initialInterval = "year",
}: {
  cards: StudioBillingPlanCard[];
  copy: typeof messages.billing;
  currencyCopy: typeof messages.currencySelector;
  locale: string;
  paid: boolean;
  simulation: boolean;
  currentInterval?: "month" | "year" | null;
  scheduledBillingInterval?: "month" | "year" | null;
  initialInterval?: "month" | "year";
}) {
  const isId = locale === "id";
  const { params, pushLocal } = useBrowseUrl();
  const selectedInterval = params.get("interval");
  const interval = selectedInterval === "month" || selectedInterval === "year" ? selectedInterval : initialInterval;
  const currency = supportedDisplayCurrencies.find((code) => code === params.get("currency")) ?? displayCurrencyForLocale(locale);
  const hasExplicitSelection = cards.some((card) => card.isSelected);

  return (
    <>
      <div className={css.plansToolbar}>
        <div className={css.intervalGroup}>
          <div aria-label={isId ? "Siklus penagihan" : "Billing interval"} className={css.intervalToggle} role="group">
            <button
              aria-pressed={interval === "month"}
              className={css.intervalBtn}
              data-active={interval === "month" || undefined}
              onClick={() => pushLocal({ interval: "month" })}
              type="button"
            >
              {copy.intervalMonthly}
            </button>
            <button
              aria-pressed={interval === "year"}
              className={css.intervalBtn}
              data-active={interval === "year" || undefined}
              onClick={() => pushLocal({ interval: "year" })}
              type="button"
            >
              <span>{copy.intervalAnnual}</span>
              <span className={css.intervalDiscount}>
                {isId ? `Hemat ${ANNUAL_DISCOUNT_PERCENT}%` : `Save ${ANNUAL_DISCOUNT_PERCENT}%`}
              </span>
            </button>
          </div>
          {interval === "year" && (
            <span className={css.intervalHint}>
              {isId ? "Kredit diberikan setiap bulan." : "Credits refill monthly."}
            </span>
          )}
        </div>

        <CurrencyDisplayBar copy={currencyCopy} locale={locale} infoLabel={copy.currencyInfo} />
      </div>

      <div className={css.planGrid}>
        {cards.map((card) => {
          const isPrimaryAction = card.isSelected || (!hasExplicitSelection && card.isRecommended);
          const displayPriceCents = interval === "year" ? card.annualMonthlyPriceCents : card.monthlyPriceCents;
          const displayPrice = formatRegionalPrice(displayPriceCents, currency, locale).formatted;
          const annualTotalDisplay = formatRegionalPrice(card.annualTotalPriceCents, currency, locale).formatted;

          return (
            <article
              className={css.planCard}
              data-current={card.isCurrent || undefined}
              data-recommended={card.isRecommended || undefined}
              data-selected={card.isSelected || undefined}
              key={card.code}
            >
              <header className={css.planHeader}>
                <span
                  className={`${css.planKicker} ${
                    card.isCurrent
                      ? css.planKickerActive
                      : card.isRecommended || card.isScheduled
                        ? css.planKickerRecommended
                        : ""
                  }`}
                >
                  {card.kickerText}
                </span>
                <h3>{card.name}</h3>
                <p className={css.planDesc}>{card.description}</p>

                <div className={css.planPriceBlock}>
                  <div className={css.planPriceLine}>
                    <span className={css.planPrice}>{displayPrice}</span>
                    <span className={css.planPeriod}>{card.perMonthLabel}</span>
                  </div>
                  <div className={css.planSubLine}>
                    <span className={css.planCredits}>{card.creditsPerMonthLabel}</span>
                    {interval === "year" && (
                      <>
                        <span className={css.planSubDot} aria-hidden="true">·</span>
                        <span className={css.intervalSavingNote}>
                          {isId ? `Tagihan ${annualTotalDisplay}/thn` : `${annualTotalDisplay}/yr`}
                        </span>
                      </>
                    )}
                    {currency !== "USD" && (
                      <>
                        <span className={css.planSubDot} aria-hidden="true">·</span>
                        <span className={css.planUsdQuiet}>
                          {interval === "year"
                            ? usdReference(card.annualTotalPriceCents, isId ? "/thn" : "/yr")
                            : usdReference(card.monthlyPriceCents)}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </header>

              <dl className={css.planSpecs}>
                {card.specs.map((spec) => (
                  <div className={css.planSpecRow} key={spec.label}>
                    <dt>{spec.label}</dt>
                    <dd>{spec.value}</dd>
                  </div>
                ))}
              </dl>

              <ul className={css.planPerks}>
                {card.perks.map((perk) => (
                  <li key={perk}>
                    <Icon name="check" size={13} className={css.perkIcon} />
                    <span>{perk}</span>
                  </li>
                ))}
              </ul>

              <div className={css.planFooter}>
                {card.isCurrent && (!currentInterval || currentInterval === interval) ? (
                  <div className={css.currentPlanNote}>
                    <Icon name="check" size={14} />
                    <span>{isId ? "Paket aktif saat ini" : "Your active plan"}</span>
                  </div>
                ) : paid ? (
                  card.canChangePlan && !(card.isScheduled && (!scheduledBillingInterval || scheduledBillingInterval === interval)) ? (
                    <BillingAction
                      copy={copy}
                      path="/api/v1/billing/change-plan"
                      body={{ code: card.code, interval }}
                      label={copy.schedule}
                      variant={isPrimaryAction ? "primary" : "secondary"}
                      fullWidth
                      confirmation={{ message: copy.scheduleConfirm, subject: card.name }}
                    />
                  ) : (
                    <div className={css.scheduledNote}>
                      <span>
                        {card.isScheduled && (!scheduledBillingInterval || scheduledBillingInterval === interval)
                          ? copy.scheduledNextPeriod
                          : card.statusNote}
                      </span>
                    </div>
                  )
                ) : (
                  <CheckoutButton
                    key={`${card.code}:${interval}`}
                    copy={copy}
                    locale={locale}
                    input={{ kind: "subscription", code: card.code, interval }}
                    label={simulation ? copy.startCheckout : copy.providerCheckout}
                    variant={isPrimaryAction ? "primary" : "secondary"}
                  />
                )}
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
