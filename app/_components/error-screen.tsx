import type { Locale } from "@/i18n/routing";
import { getErrorCopy, type ErrorCodeKind } from "@/lib/error-copy";
import { ErrorReference, ErrorRetryButton } from "./error-actions";
import styles from "./error-screen.module.css";

export interface ErrorScreenProps {
  code: ErrorCodeKind;
  locale: Locale;
  titleId?: string;
  digest?: string | null;
  onRetry?: () => void;
  primaryHref?: string;
  primaryLabel?: string;
  secondaryHref?: string;
  secondaryLabel?: string;
  showLocaleSwitch?: boolean;
}

export function ErrorScreen({
  code,
  locale,
  titleId = "error-screen-title",
  digest,
  onRetry,
  primaryHref,
  primaryLabel,
  secondaryHref,
  secondaryLabel,
  showLocaleSwitch = false,
}: ErrorScreenProps) {
  const copy = getErrorCopy(locale, code);
  const home = `/${locale}`;
  const studio = `${home}/studio`;
  const support = `${home}/support`;
  const resolvedPrimaryHref = primaryHref ?? (code === "401" ? `${home}/sign-in` : code === "403" ? studio : home);
  const resolvedSecondaryHref = secondaryHref ?? (code === "404" || code === "403" ? `${home}/support` : home);
  const showStudioLink = code !== "401" && studio !== resolvedPrimaryHref && studio !== resolvedSecondaryHref;

  return (
    <main className={styles.shell}>
      <header className={styles.header}>
        <a className={styles.brandRow} href={home}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt="" className={styles.emblem} height={34} src="/brand/kisalora-emblem-transparent.png" width={34} />
          <span className={styles.brandName}>Kisalora</span>
        </a>
      </header>
      <section aria-labelledby={titleId} className={styles.content} role={code === "500" ? "alert" : undefined}>
        <div className={styles.codeColumn}>
          <p className={styles.numeral}>{code}</p>
        </div>
        <div className={styles.details}>
          <h1 className={styles.title} id={titleId}>{copy.title}</h1>
          <p className={styles.description}>{copy.description}</p>
          {digest && <ErrorReference digest={digest} label={copy.referenceLabel} copyLabel={copy.copyLabel} copiedLabel={copy.copiedLabel} />}
          <div className={styles.actions}>
            {onRetry ? (
              <ErrorRetryButton label={primaryLabel ?? copy.retryAction} onRetry={onRetry} />
            ) : (
              <a className={styles.primaryAction} href={resolvedPrimaryHref}>
                {primaryLabel ?? copy.primaryAction} <span aria-hidden="true">→</span>
              </a>
            )}
            {(onRetry || resolvedSecondaryHref !== resolvedPrimaryHref) && (
              <a className={styles.secondaryAction} href={resolvedSecondaryHref}>{secondaryLabel ?? copy.secondaryAction}</a>
            )}
            {showStudioLink && <a className={styles.secondaryAction} href={studio}>{copy.studioAction}</a>}
          </div>
        </div>
      </section>
      <footer className={styles.footer}>
        {resolvedSecondaryHref !== support && <a href={support}>{locale === "id" ? "Pusat bantuan" : "Help center"}</a>}
        {showLocaleSwitch && (
          <nav aria-label={locale === "id" ? "Bahasa" : "Language"} className={styles.localeLinks}>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/en">English</a>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/id">Bahasa Indonesia</a>
          </nav>
        )}
      </footer>
    </main>
  );
}
