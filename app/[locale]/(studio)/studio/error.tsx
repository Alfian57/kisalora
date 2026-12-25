"use client";

import { useTranslations } from "next-intl";
import styles from "./chrome/studio.module.css";

export default function StudioError({ reset }: { reset: () => void }) {
  const t = useTranslations("hub");
  return <div className={styles.loading}>
    <p role="alert">{t("workspaceError")}</p>
    <button type="button" className={styles.primary} onClick={reset}>{t("reload")}</button>
  </div>;
}
