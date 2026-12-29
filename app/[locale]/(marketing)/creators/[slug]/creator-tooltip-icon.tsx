"use client";

import Link from "next/link";
import { Icon, type IconName } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import css from "./creator-portfolio.module.css";

export function CreatorStatusIcon({
  icon = "globe",
  label,
  tone = "green",
}: {
  icon?: IconName;
  label: string;
  tone?: "green" | "muted";
}) {
  return (
    <Tooltip content={label} side="top">
      <span
        aria-label={label}
        className={css.statusIcon}
        data-tone={tone}
        role="img"
        tabIndex={0}
      >
        <Icon name={icon} size={16} />
      </span>
    </Tooltip>
  );
}

export function CreatorInfoTooltip({
  content,
  label,
  icon = "info",
}: {
  content: string;
  label: string;
  icon?: IconName;
}) {
  return (
    <Tooltip content={content} side="top">
      <button type="button" className={css.infoBtn} aria-label={label}>
        <Icon name={icon} size={15} />
      </button>
    </Tooltip>
  );
}

export function CreatorIconLink({
  href,
  icon,
  label,
}: {
  href: string;
  icon: IconName;
  label: string;
}) {
  return (
    <Tooltip content={label} side="top">
      <Link aria-label={label} className={css.iconBtn} href={href}>
        <Icon name={icon} size={16} />
      </Link>
    </Tooltip>
  );
}
