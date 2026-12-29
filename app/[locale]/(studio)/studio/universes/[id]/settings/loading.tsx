import { getTranslations } from "next-intl/server";
import { HubPageSkeleton } from "@/app/studio-skeletons";

export default async function UniverseSettingsLoading() {
  const t = await getTranslations("studio");
  return <HubPageSkeleton label={t("loading")} variant="form" />;
}
