"use client";

import { useState } from "react";
import type { PlanCode } from "@/modules/plans/catalog";
import styles from "./film-landing.module.css";

export interface PricingCardData {
  code: PlanCode;
  name: string;
  description: string;
  monthlyCurrency: string | null;
  monthlyPrice: string;
  annualMonthlyPrice: string;
  annualTotalLabel: string;
  monthlyUsdRef?: string | null;
  annualUsdRef?: string | null;
  perMonth: string;
  billedAnnuallyLabel: string;
  recommendedLabel: string;
  anchorLabel: string;
  ctaHref: string | null;
  ctaAnnualHref: string | null;
  ctaLabel: string;
  previewLabel: string;
  features: ReadonlyArray<readonly [string, string]>;
}

export function PricingCardsClient({
  cards,
  monthlyLabel,
  annualLabel,
  saveBadge,
}: {
  cards: PricingCardData[];
  monthlyLabel: string;
  annualLabel: string;
  saveBadge: string;
}) {
  const [interval, setInterval] = useState<"month" | "year">("year");

  return (
    <>
      <div className={styles.billingToggleRow}>
        <div aria-label={monthlyLabel + " / " + annualLabel} className={styles.billingToggle} role="group">
          <button
            aria-pressed={interval === "month"}
            className={styles.billingToggleBtn}
            data-active={interval === "month" || undefined}
            onClick={() => setInterval("month")}
            type="button"
          >
            {monthlyLabel}
          </button>
          <button
            aria-pressed={interval === "year"}
            className={styles.billingToggleBtn}
            data-active={interval === "year" || undefined}
            onClick={() => setInterval("year")}
            type="button"
          >
            <span>{annualLabel}</span>
            <span className={styles.billingSaveBadge}>{saveBadge}</span>
          </button>
        </div>
      </div>

      <div className={styles.planGrid}>
        {cards.map((card) => {
          const isAnnual = interval === "year" && Boolean(card.monthlyCurrency);
          const displayPrice = isAnnual ? card.annualMonthlyPrice : card.monthlyPrice;
          const href = isAnnual ? (card.ctaAnnualHref ?? card.ctaHref) : card.ctaHref;
          const isRecommended = card.code === "creator";
          const isAnchor = card.code === "studio";

          return (
            <article
              className={styles.planCard}
              data-recommended={isRecommended || undefined}
              key={card.code}
            >
              <header>
                <div className={styles.planName}>
                  <h3>{card.name}</h3>
                  {isRecommended && <span className={styles.planBadge}>{card.recommendedLabel}</span>}
                  {isAnchor && <span className={styles.planBadgeMuted}>{card.anchorLabel}</span>}
                </div>
                <p className={styles.price}>
                  {card.monthlyCurrency && <span>{card.monthlyCurrency}</span>}
                  {displayPrice}
                  {card.monthlyCurrency && <span>{card.perMonth}</span>}
                </p>
                {isAnnual && (
                  <p className={styles.annualSubNote}>
                    {card.billedAnnuallyLabel}: <strong>{card.annualTotalLabel}</strong>
                  </p>
                )}
                {(isAnnual ? card.annualUsdRef : card.monthlyUsdRef) && (
                  <p className={styles.topUpUsd}>{isAnnual ? card.annualUsdRef : card.monthlyUsdRef}</p>
                )}
              </header>
              <p className={styles.planDescription}>{card.description}</p>
              <dl className={styles.planFeatures}>
                {card.features.map(([label, value]) => (
                  <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                ))}
              </dl>
              <div className={styles.planFooter}>
                {href ? (
                  <a className={styles.planAction} href={href}>
                    {card.ctaLabel} <span aria-hidden="true">↗</span>
                  </a>
                ) : (
                  <p>{card.previewLabel}</p>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
