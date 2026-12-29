import { getTranslations } from "next-intl/server";
import { UniverseOverviewSkeleton } from "@/app/studio-skeletons";

export default async function UniverseOverviewLoading() {
  const t = await getTranslations("studio");
  return <UniverseOverviewSkeleton label={t("loading")} />;
}
