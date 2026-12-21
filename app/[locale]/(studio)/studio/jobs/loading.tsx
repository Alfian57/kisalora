import { getTranslations } from "next-intl/server";
import styles from "../chrome/studio.module.css";

export default async function JobsLoading() {
  const t = await getTranslations("studio");
  return <p className={styles.loading} role="status">{t("loading")}</p>;
}
