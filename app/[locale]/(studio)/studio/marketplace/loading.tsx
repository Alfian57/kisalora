import { getTranslations } from "next-intl/server";
import { HubPageSkeleton } from "@/app/studio-skeletons";

export default async function MarketplaceLoading() {
  const t = await getTranslations("studio");
  return <HubPageSkeleton label={t("loading")} variant="cards" tabs={2} cards={6} />;
}
