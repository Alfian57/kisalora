"use client";

import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import css from "./billing.module.css";

export function BillingInfoTooltip({ content, label }: { content: string; label: string }) {
  return (
    <Tooltip content={content} side="top">
      <button type="button" className={css.infoBtn} aria-label={label}>
        <Icon name="info" size={15} />
      </button>
    </Tooltip>
  );
}
