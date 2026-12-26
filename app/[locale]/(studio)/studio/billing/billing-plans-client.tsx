"use client";

import { useState } from "react";
import { Icon } from "@/app/studio-icon";
import type messages from "@/messages/en.json";
import { ANNUAL_DISCOUNT_PERCENT } from "@/modules/plans/catalog";
import type { paidPlans } from "@/modules/billing/contracts";
import { BillingAction, CheckoutButton } from "./billing-actions";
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
  monthlyPriceLabel: string;
  annualMonthlyPriceLabel: string;
  annualTotalPriceLabel: string;
  monthlyUsdLabel: string;
  annualUsdLabel: string;
  perMonthLabel: string;
  creditsPerMonthLabel: string;
  specs: Array<{ label: string; value: string }>;
  perks: string[];
  canChangePlan: boolean;
  statusNote: string;
}

export function BillingPlansClient({
  cards,
  copy,
  locale,
  paid,
  simulation,
  currentInterval = null,
  scheduledBillingInterval = null,
  initialInterval = "year",
}: {
  cards: StudioBillingPlanCard[];
  copy: typeof messages.billing;
  locale: string;
  paid: boolean;
  simulation: boolean;
  currentInterval?: "month" | "year" | null;
  scheduledBillingInterval?: "month" | "year" | null;
  initialInterval?: "month" | "year";
}) {
  const isId = locale === "id";
  const [interval, setInterval] = useState<"month" | "year">(initialInterval);

  return (
    <>
      <div className={css.intervalBar}>
        <div aria-label={isId ? "Siklus penagihan" : "Billing interval"} className={css.intervalToggle} role="group">
          <button
            aria-pressed={interval === "month"}
            className={css.intervalBtn}
            data-active={interval === "month" || undefined}
            onClick={() => setInterval("month")}
            type="button"
          >
            {isId ? "Bulanan" : "Monthly"}
          </button>
          <button
            aria-pressed={interval === "year"}
            className={css.intervalBtn}
            data-active={interval === "year" || undefined}
            onClick={() => setInterval("year")}
            type="button"
          >
            <span>{isId ? "Tahunan" : "Annual"}</span>
            <span className={css.intervalBadge}>
              {isId ? `Hemat ${ANNUAL_DISCOUNT_PERCENT}%` : `Save ${ANNUAL_DISCOUNT_PERCENT}%`}
            </span>
          </button>
        </div>
        <span className={css.intervalHint}>
          {interval === "year"
            ? (isId
              ? "Kredit tetap diteteskan setiap bulan sepanjang 12 bulan dengan harga efektif lebih hemat 20%."
              : "Credits refill monthly across 12 months while locking in 20% annual savings.")
            : (isId
              ? "Fleksibel per bulan — beralih ke tahunan kapan saja untuk hemat 20%."
              : "Flexible month-to-month — switch to annual anytime to save 20%.")}
        </span>
      </div>

      <div className={css.planGrid}>
        {cards.map((card) => (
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
                    : !card.isRecommended && !card.isScheduled
                      ? css.planKickerMuted
                      : ""
                }`}
              >
                {card.kickerText}
              </span>
              <h3>{card.name}</h3>
              <p className={css.planDesc}>{card.description}</p>

              <div className={css.planPriceBlock}>
                <div className={css.planPriceLine}>
                  <span className={css.planPrice}>
                    {interval === "year" ? card.annualMonthlyPriceLabel : card.monthlyPriceLabel}
                  </span>
                  <span className={css.planPeriod}>{card.perMonthLabel}</span>
                </div>
                <div className={css.planSubLine}>
                  <span>{card.creditsPerMonthLabel}</span>
                  {interval === "year" && (
                    <>
                      <span className={css.planSubDot} aria-hidden="true">·</span>
                      <span className={css.intervalSavingNote}>
                        {isId ? `Tagihan ${card.annualTotalPriceLabel}/thn` : `${card.annualTotalPriceLabel}/yr`}
                      </span>
                    </>
                  )}
                  {isId && (
                    <>
                      <span className={css.planSubDot} aria-hidden="true">·</span>
                      <span className={css.planUsdQuiet}>
                        {interval === "year" ? card.annualUsdLabel : card.monthlyUsdLabel}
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
                    variant="primary"
                    fullWidth
                    confirmation={{ message: copy.scheduleConfirm, subject: card.name }}
                  />
                ) : (
                  <div className={css.currentPlanNote}>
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
                />
              )}
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
