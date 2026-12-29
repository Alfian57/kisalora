import { getTranslations } from "next-intl/server";
import { HubPageSkeleton } from "@/app/studio-skeletons";

export default async function PublicMarketplaceLoading() {
  const t = await getTranslations("navigation");
  return <HubPageSkeleton label={t("loading")} variant="cards" tabs={2} cards={6} />;
}
