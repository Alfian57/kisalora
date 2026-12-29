"use client";

import { useId } from "react";
import { useBrowseUrl } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import type messages from "@/messages/en.json";
import {
  displayCurrencyForLocale,
  supportedDisplayCurrencies,
} from "@/modules/plans/pricing-display";
import css from "./billing.module.css";

type CurrencyCopy = typeof messages.currencySelector;

export function CurrencyDisplayBar({
  copy,
  locale,
  infoLabel,
}: {
  copy: CurrencyCopy;
  locale: string;
  infoLabel: string;
}) {
  const selectId = useId();
  const { params, pushLocal } = useBrowseUrl();
  const currency = supportedDisplayCurrencies.find((code) => code === params.get("currency")) ?? displayCurrencyForLocale(locale);

  return (
    <div className={css.currencyControl}>
      <label className={css.currencyLabel} htmlFor={selectId}>
        {copy.label}
      </label>
      <div className={css.currencySelectWrap}>
        <select
          id={selectId}
          aria-label={copy.label}
          className={css.currencySelect}
          value={currency}
          onChange={(event) => pushLocal({ currency: event.target.value })}
        >
          {supportedDisplayCurrencies.map((code) => (
            <option key={code} value={code}>{code}</option>
          ))}
        </select>
        <Tooltip content={copy.disclosure} side="top">
          <button type="button" className={css.infoBtn} aria-label={infoLabel}>
            <Icon name="info" size={15} />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
