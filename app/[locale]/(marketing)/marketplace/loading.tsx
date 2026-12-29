import { getTranslations } from "next-intl/server";
import { PageLoading } from "@/app/loading-state";

export default async function PublicMarketplaceLoading() {
  const t = await getTranslations("navigation");
  return <PageLoading label={t("loading")} />;
}
