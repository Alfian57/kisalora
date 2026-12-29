import { getTranslations } from "next-intl/server";
import { PageLoading } from "@/app/loading-state";

export default async function CreatorProjectLoading() {
  const t = await getTranslations("studio");
  return <PageLoading label={t("loading")} />;
}
