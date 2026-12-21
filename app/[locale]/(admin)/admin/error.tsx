"use client";

import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import styles from "./admin.module.css";

export default function AdminError({ reset }: { reset: () => void }) {
  const t = useTranslations("admin");
  return <div className={styles.sectionStack}>
    <p className={styles.notice} role="alert">{t("requestFailed")}</p>
    <div className={styles.formActions}>
      <button type="button" className={workspace.secondary} onClick={reset}>
        <Icon name="refresh" size={16} />{t("loadRetry")}
      </button>
    </div>
  </div>;
}
