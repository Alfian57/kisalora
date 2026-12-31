"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "@/app/studio-icon";
import { InlineTriggerSkeleton } from "@/app/studio-skeletons";
import { getModelBrand } from "@/modules/generation/model-brand";
import css from "./model-select-dropdown.module.css";

export type ModelSelectOption = {
  code: string;
  displayName: string;
  endpoint?: string | null;
  subtitle?: string;
  bestFor?: string;
  tier?: "draft" | "standard" | "premium";
  tierLabel?: string;
  recommended?: boolean;
  recommendedLabel?: string;
  rightText?: string;
  locked?: boolean;
  lockLabel?: string;
};

export function ModelBrandLogo({
  code,
  endpoint,
  displayName,
  size = 16,
}: {
  code: string;
  endpoint?: string | null;
  displayName?: string | null;
  size?: number;
}) {
  const brand = getModelBrand(code, endpoint, displayName);
  return (
    <span className={css.logoBadge} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={brand.logoSrc} alt="" width={size} height={size} />
    </span>
  );
}

export function ModelSelectDropdown({
  ariaLabel,
  options,
  value,
  onChange,
  disabled = false,
  loading = false,
  compact = false,
  loadingText = "Loading...",
  emptyText = "No models available",
}: {
  ariaLabel: string;
  options: ModelSelectOption[];
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
  loading?: boolean;
  compact?: boolean;
  loadingText?: string;
  emptyText?: string;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const selected = options.find((item) => item.code === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    function handleClickOutside(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  function openMenu() {
    if (disabled || loading || options.length === 0) return;
    const idx = options.findIndex((o) => o.code === value);
    setActiveIndex(idx >= 0 ? idx : 0);
    setOpen(true);
  }

  function pickOption(item: ModelSelectOption) {
    if (item.locked) return;
    onChange(item.code);
    setOpen(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled || loading || options.length === 0) return;
    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        setOpen(false);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        openMenu();
      } else {
        setActiveIndex((prev) => (prev + 1) % options.length);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openMenu();
      } else {
        setActiveIndex((prev) => (prev <= 0 ? options.length - 1 : prev - 1));
      }
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && open) {
      event.preventDefault();
      const target = options[activeIndex];
      if (target && !target.locked) {
        pickOption(target);
      }
    }
  }

  if (loading) {
    return (
      <div ref={rootRef} className={css.root}>
        <InlineTriggerSkeleton label={loadingText} />
      </div>
    );
  }

  return (
    <div ref={rootRef} className={css.root}>
      <button
        type="button"
        className={css.trigger}
        data-compact={compact || undefined}
        disabled={disabled || loading || options.length === 0}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleKeyDown}
      >
        {ariaLabel && <span className="sr-only">{ariaLabel}: </span>}
        <span className={css.triggerLeft}>
          {selected && !loading && (
            <ModelBrandLogo
              code={selected.code}
              endpoint={selected.endpoint}
              displayName={selected.displayName}
              size={compact ? 16 : 16}
            />
          )}
          <span className={css.triggerMeta}>
            <span className={css.triggerTitleRow}>
              <span className={css.triggerName}>
                {loading ? loadingText : selected ? selected.displayName : emptyText}
              </span>
              {!compact && !loading && selected?.recommended && selected.recommendedLabel && (
                <span className={css.recommendedTag}>{selected.recommendedLabel}</span>
              )}
              {!compact && !loading && selected?.tierLabel && (
                <span className={css.tierTag} data-tier={selected.tier}>{selected.tierLabel}</span>
              )}
            </span>
            {!compact && !loading && (selected?.bestFor || selected?.subtitle) && (
              <span className={css.triggerSub}>{selected.bestFor ?? selected.subtitle}</span>
            )}
          </span>
        </span>

        <span className={css.triggerRight}>
          {!loading && selected?.locked && (
            <span className={css.lockInfo}>
              <Icon name="lock" size={11} />
              {selected.lockLabel}
            </span>
          )}
          {!loading && selected?.rightText && (
            <span className={css.creditTag}>{selected.rightText}</span>
          )}
          <Icon name="chevronDown" size={15} className={css.chevron} />
        </span>
      </button>

      {open && (
        <div id={listboxId} className={css.menu} role="listbox" aria-label={ariaLabel}>
          {options.map((item, idx) => {
            const isSelected = item.code === selected?.code;
            const isActive = idx === activeIndex;
            return (
              <button
                key={item.code}
                type="button"
                role="option"
                className={css.option}
                aria-selected={isSelected}
                aria-disabled={item.locked || undefined}
                data-active={isActive || undefined}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => pickOption(item)}
              >
                <span className={css.optionLeft}>
                  <ModelBrandLogo
                    code={item.code}
                    endpoint={item.endpoint}
                    displayName={item.displayName}
                  />
                  <span className={css.optionText}>
                    <span className={css.optionTitleRow}>
                      <span className={css.optionTitle}>{item.displayName}</span>
                      {item.recommended && item.recommendedLabel && (
                        <span className={css.recommendedTag}>{item.recommendedLabel}</span>
                      )}
                      {item.tierLabel && (
                        <span className={css.tierTag} data-tier={item.tier}>{item.tierLabel}</span>
                      )}
                    </span>
                    {item.bestFor && <span className={css.optionBestFor}>{item.bestFor}</span>}
                    {item.subtitle && <span className={css.optionSub}>{item.subtitle}</span>}
                  </span>
                </span>

                <span className={css.optionRight}>
                  {item.locked ? (
                    <span className={css.lockInfo}>
                      <Icon name="lock" size={11} />
                      {item.lockLabel}
                    </span>
                  ) : isSelected ? (
                    <Icon name="check" size={14} className={css.checkIcon} />
                  ) : null}
                  {item.rightText && <span className={css.creditTag}>{item.rightText}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
