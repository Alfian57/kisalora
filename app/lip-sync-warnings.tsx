"use client";

import { useTranslations } from "next-intl";
import type { ContinuityWarning } from "@/modules/story/production";
import styles from "@/app/dialog.module.css";

export function LipSyncWarnings({ warnings, checked, onChange }: {
  warnings: ContinuityWarning[];
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const t = useTranslations("generation");
  const studio = useTranslations("production");
  const pending = warnings.filter((warning) => !warning.acknowledged);
  if (!pending.length) return null;
  return <>
    <ul className={styles.warnings}>
      {pending.map(({ id, code, before, after }) => <li key={id}>
        {code === "archivedMedia" || code === "staleProp" ? studio(code) : t(`warnings.${code}`)}
        {before && after ? ` ${before} → ${after}` : ""}
      </li>)}
    </ul>
    <label className={styles.check}>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {t("acknowledge")}
    </label>
  </>;
}
