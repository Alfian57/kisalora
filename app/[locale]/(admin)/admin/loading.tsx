import { getTranslations } from "next-intl/server";
import { PageLoading } from "@/app/loading-state";

export default async function AdminLoading() {
  const t = await getTranslations("admin");
  return <PageLoading label={t("loading")} />;
}
