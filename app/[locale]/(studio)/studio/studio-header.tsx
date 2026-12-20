import type { ReactNode } from "react";
import type { Locale } from "@/i18n/routing";
import styles from "@/app/workspace.module.css";

export function StudioHeader({ locale, copy, children }: {
  locale: Locale;
  copy: { navigation: string; title: string; settings: string };
  children?: ReactNode;
}) {
  const studio = `/${locale}/studio`;
  return (
    <header className={styles.bar}>
      <div className={styles.barInner}>
        <a className={styles.brand} href={studio}>Kisalora</a>
        <nav aria-label={copy.navigation} className={styles.navigation}>
          <a href={studio}>{copy.title}</a>
          <a href={`${studio}/settings`}>{copy.settings}</a>
          {children}
        </nav>
      </div>
    </header>
  );
}
