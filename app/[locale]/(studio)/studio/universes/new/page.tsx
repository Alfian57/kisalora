import { getLocale, getMessages } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import styles from "@/app/workspace.module.css";
import { UniverseForm } from "../../universe-form";

export default async function NewUniversePage() {
  const [locale, { studio: copy }] = await Promise.all([getLocale(), getMessages()]);
  await requireAccount(locale);
  return (
    <div className={styles.narrow}>
      <a className={styles.breadcrumb} href={`/${locale}/studio`}>{copy.title}</a>
      <div className={styles.panel}>
        <h1 className={styles.title}>{copy.new}</h1>
        <p className={styles.intro}>{copy.emptyDescription}</p>
        <UniverseForm copy={copy} defaultLanguage={locale} destination={`/${locale}/studio/universes`} />
      </div>
    </div>
  );
}
