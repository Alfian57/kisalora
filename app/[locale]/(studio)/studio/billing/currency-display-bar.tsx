"use client";

import { useState } from "react";
import type messages from "@/messages/en.json";
import {
  displayCurrencyForLocale,
  formatRegionalPrice,
  supportedDisplayCurrencies,
  type DisplayCurrency,
} from "@/modules/plans/pricing-display";
import styles from "@/app/workspace.module.css";

type CurrencyCopy = typeof messages.currencySelector;

export function CurrencyDisplayBar({
  copy,
  locale,
  plans,
}: {
  copy: CurrencyCopy;
  locale: string;
  plans: Array<{ code: string; label: string; priceCents: number }>;
}) {
  const [currency, setCurrency] = useState<DisplayCurrency>(() => displayCurrencyForLocale(locale));

  return (
    <section className={styles.panel} style={{ display: "grid", gap: "0.6rem" }} aria-label={copy.label}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
        <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.88rem" }}>
          <span>{copy.label}</span>
          <select
            className={styles.input}
            value={currency}
            onChange={(event) => setCurrency(event.target.value as DisplayCurrency)}
            style={{ width: "auto" }}
          >
            {supportedDisplayCurrencies.map((code) => (
              <option key={code} value={code}>{code}</option>
            ))}
          </select>
        </label>
        <small style={{ opacity: 0.75 }}>{copy.disclosure}</small>
      </div>
      <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap", fontSize: "0.88rem" }}>
        {plans.map((plan) => (
          <span key={plan.code}>
            <strong>{plan.label} ({copy.regularMonthly}):</strong> {formatRegionalPrice(plan.priceCents, currency, locale).formatted}
          </span>
        ))}
      </div>
    </section>
  );
}
