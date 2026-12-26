import type { ReactNode } from "react";
import type { Locale } from "@/i18n/routing";
import { getErrorCopy, type ErrorCodeKind } from "@/lib/error-copy";
import { ErrorDigestChip, ErrorRetryButton } from "./error-actions";
import styles from "./error-screen.module.css";

export interface ErrorScreenProps {
  code: ErrorCodeKind;
  locale: Locale;
  titleId?: string;
  compact?: boolean;
  digest?: string | null;
  onRetry?: () => void;
  primaryHref?: string;
  primaryLabel?: string;
  secondaryHref?: string;
  secondaryLabel?: string;
  extraLinks?: ReactNode;
  showLocaleSwitch?: boolean;
}

export function ErrorScreen({
  code,
  locale,
  titleId = "error-screen-title",
  compact = false,
  digest,
  onRetry,
  primaryHref,
  primaryLabel,
  secondaryHref,
  secondaryLabel,
  extraLinks,
  showLocaleSwitch = false,
}: ErrorScreenProps) {
  const copy = getErrorCopy(locale, code);
  const home = `/${locale}`;
  const resolvedPrimaryHref = primaryHref ?? (code === "401" ? `${home}/sign-in` : code === "403" ? `${home}/studio` : home);
  const resolvedPrimaryLabel = primaryLabel ?? copy.primaryAction;
  const resolvedSecondaryHref = secondaryHref ?? (code === "404" || code === "403" ? `${home}/support` : home);
  const resolvedSecondaryLabel = secondaryLabel ?? copy.secondaryAction;
  const isDanger = code === "500" || code === "403";

  return (
    <main className={compact ? `${styles.shell} ${styles.compact}` : styles.shell}>
      <section aria-labelledby={titleId} className={styles.card} role={code === "500" ? "alert" : undefined}>
        <div className={styles.topRow}>
          <div className={styles.brandRow}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt=""
              className={styles.emblem}
              decoding="async"
              height={36}
              loading="lazy"
              src="/brand/kisalora-emblem-transparent.png"
              width={36}
            />
            <span className={styles.brandName}>Kisalora</span>
          </div>

          <span className={isDanger ? `${styles.codePill} ${styles.codePillDanger}` : styles.codePill}>
            <span aria-hidden="true" className={styles.dot} />
            <span>{copy.kicker}</span>
          </span>
        </div>

        <p aria-hidden="true" className={styles.numeral}>{code}</p>

        <h1 className={styles.title} id={titleId}>
          {copy.title}
        </h1>

        <p className={styles.description}>{copy.description}</p>

        {digest && (
          <ErrorDigestChip
            copiedLabel={copy.copiedLabel}
            copyLabel={copy.copyLabel}
            digest={digest}
            label={copy.referenceLabel}
          />
        )}

        <div className={styles.actions}>
          {onRetry ? (
            <ErrorRetryButton label={primaryLabel ?? copy.retryAction} onRetry={onRetry} />
          ) : (
            <a className={styles.primaryAction} href={resolvedPrimaryHref}>
              <span>{resolvedPrimaryLabel}</span>
              <span aria-hidden="true">→</span>
            </a>
          )}

          <a className={styles.secondaryAction} href={resolvedSecondaryHref}>
            {resolvedSecondaryLabel}
          </a>

          {code !== "403" && code !== "401" && (
            <a className={styles.secondaryAction} href={`${home}/studio`}>
              {copy.studioAction}
            </a>
          )}

          {extraLinks}
        </div>

        {showLocaleSwitch && (
          <nav aria-label="Language" className={styles.localeLinks}>
            {/* Hard navigation intentionally resets broken router state from global error boundaries */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/en">English (/en)</a>
            <span aria-hidden="true">·</span>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/id">Bahasa Indonesia (/id)</a>
          </nav>
        )}
      </section>
    </main>
  );
}
