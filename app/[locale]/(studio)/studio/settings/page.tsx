import { getLocale, getMessages } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import styles from "@/app/workspace.module.css";
import { ProfileForm } from "./profile-form";

export const instant = false;

export default async function SettingsPage() {
  const [locale, { studio: copy }] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAccount(locale);
  return (
    <div className={`${styles.narrow} ${styles.panel}`}>
      <h1 className={styles.title}>{copy.settings}</h1>
      <p className={styles.intro}>{account.email}</p>
      <ProfileForm account={{ name: account.name, locale: account.locale }} copy={copy} locale={locale} />
    </div>
  );
}
