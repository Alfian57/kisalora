"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import { Tooltip } from "@/app/studio-tooltip";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import type { Option } from "./creative-ui";
import type { Usage } from "./reference-data";
import prodCss from "./production.module.css";
import css from "./studio-cards.module.css";

export function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY)) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

export type CardFieldProps = {
  name?: string;
  title: string;
  value?: string | number | null;
  controlled?: boolean;
  onChange?: (next: string) => void;
  max?: number;
  multiline?: boolean;
  rows?: number;
  required?: boolean;
  number?: number;
  step?: number;
  options?: Option[];
  pattern?: string;
  placeholder?: string;
  disabled?: boolean;
  tone?: "default" | "secret";
};

export function CardField({
  name,
  title,
  value,
  controlled = false,
  onChange,
  max = 400,
  multiline,
  rows = 2,
  required,
  number,
  step,
  options,
  pattern,
  placeholder,
  disabled,
  tone = "default",
}: CardFieldProps) {
  const c = useTranslations("creative");
  const resolvedPlaceholder =
    placeholder ?? (number !== undefined ? String(number) : c("fieldPlaceholder", { field: title.toLocaleLowerCase() }));

  const valProps = controlled
    ? { value: value ?? "", onChange: (e: { target: { value: string } }) => onChange?.(e.target.value) }
    : { defaultValue: value ?? "" };

  return (
    <label className={css.editFieldCard} data-tone={tone !== "default" ? tone : undefined}>
      <span className={css.editFieldLabel}>
        <FieldCaption required={required}>{title}</FieldCaption>
      </span>
      {options ? (
        <select name={name} required={required} disabled={disabled} className={css.editFieldSelect} {...valProps}>
          <option value="" disabled={required}>{required ? c("selectPlaceholder", { field: title.toLocaleLowerCase() }) : c("noReference")}</option>
          {options.map((row) => <option key={row.value} value={row.value}>{row.label}</option>)}
        </select>
      ) : multiline ? (
        <textarea
          name={name}
          required={required}
          disabled={disabled}
          rows={rows}
          maxLength={max}
          placeholder={resolvedPlaceholder}
          className={css.editFieldTextarea}
          {...valProps}
        />
      ) : number !== undefined ? (
        <input
          type="number"
          name={name}
          required={required}
          disabled={disabled}
          min={number}
          max={max}
          step={step}
          placeholder={resolvedPlaceholder}
          className={css.editFieldInput}
          {...valProps}
        />
      ) : (
        <input
          name={name}
          required={required}
          disabled={disabled}
          maxLength={max}
          pattern={pattern}
          placeholder={resolvedPlaceholder}
          className={css.editFieldInput}
          {...valProps}
        />
      )}
    </label>
  );
}

export function StudioEmptyState({
  icon,
  title,
  body,
  stage = false,
  embedded = false,
  headingLevel = 3,
  actions,
}: {
  icon: IconName;
  title: string;
  body?: string;
  stage?: boolean;
  embedded?: boolean;
  headingLevel?: 2 | 3;
  actions?: ReactNode;
}) {
  return (
    <div className={stage && !embedded ? css.emptyStageWrap : undefined}>
      <StudioHubEmpty
        icon={icon}
        title={title}
        description={body}
        action={actions}
        embedded={embedded}
        headingLevel={headingLevel}
      />
    </div>
  );
}

export function HistoryPreviewBanner({
  versionNumber,
  subtitle,
  editable,
  onExit,
  onRestore,
}: {
  versionNumber: number;
  subtitle: string;
  editable: boolean;
  onExit: () => void;
  onRestore?: () => void;
}) {
  const t = useTranslations("production");
  return (
    <div className={css.previewBanner} role="status">
      <div className={css.previewBannerMeta}>
        <span className={css.previewBannerTitle}>
          <Icon name="history" size={15} />
          {t("historyPreviewTitle", { version: versionNumber })}
        </span>
        <small>{subtitle}</small>
      </div>
      <div className={css.previewBannerActions}>
        <button type="button" className={prodCss.btn} onClick={onExit}>
          {t("historyBackToLatest")}
        </button>
        {editable && onRestore && (
          <button type="button" className={prodCss.primary} onClick={onRestore}>
            <Icon name="history" size={14} />
            {t("historyRestore")}
          </button>
        )}
      </div>
    </div>
  );
}

export function ScrollToSaveFab({
  footerRef,
  busy = false,
  label,
}: {
  footerRef: RefObject<HTMLDivElement | null>;
  busy?: boolean;
  label?: string;
}) {
  const t = useTranslations("production");
  const pt = useTranslations("persona");
  const [footerVisible, setFooterVisible] = useState(true);

  useEffect(() => {
    const el = footerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const root = findScrollParent(el);
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setFooterVisible(entry.isIntersecting);
      },
      { root, rootMargin: "0px 0px 96px 0px", threshold: 0 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [footerRef]);

  if (footerVisible || busy) return null;

  return (
    <div className={css.saveFabDock}>
      <Tooltip content={pt("scrollToSave")} side="top">
        <button
          type="button"
          className={css.saveFab}
          aria-label={pt("scrollToSave")}
          onClick={() => footerRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })}
        >
          <Icon name="save" size={15} />
          <span>{label ?? t("save")}</span>
        </button>
      </Tooltip>
    </div>
  );
}

export function UsageListTab({
  usage,
  path,
  emptyTitle,
  emptyBody,
}: {
  usage: Usage;
  path: string;
  emptyTitle?: string;
  emptyBody?: string;
}) {
  const t = useTranslations("production");
  if (!usage.length) {
    return (
      <StudioEmptyState
        icon="link"
        title={emptyTitle ?? t("usageEmptyTitle")}
        body={emptyBody ?? t("usageEmptyBody")}
      />
    );
  }
  return (
    <div className={css.usageList}>
      {usage.map((row) => (
        <Link
          key={row.shotId ?? row.sceneId}
          className={css.usageCard}
          prefetch={false}
          href={`${path}/stories/${row.storyId}?scene=${row.sceneId}${row.shotId ? `&shot=${row.shotId}` : ""}`}
        >
          <span className={css.usageBody}>
            <span className={css.usageHead}>
              <Icon name="storyboard" size={16} />
              <strong className={css.usageTitle}>{row.shot ?? row.scene}</strong>
            </span>
            <small className={css.usageMeta}>
              {row.story} · {row.scene}
            </small>
          </span>
        </Link>
      ))}
    </div>
  );
}
