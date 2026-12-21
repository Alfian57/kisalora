import { getTranslations } from "next-intl/server";
import styles from "./admin.module.css";

export default async function AdminLoading() {
  const t = await getTranslations("admin");
  return <p className={styles.notice} role="status">{t("loading")}</p>;
}
