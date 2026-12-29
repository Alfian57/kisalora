import { getTranslations } from "next-intl/server";
import { HubPageSkeleton } from "@/app/studio-skeletons";

export default async function CreatorProjectLoading() {
  const t = await getTranslations("studio");
  return <HubPageSkeleton label={t("loading")} variant="profile" tabs={2} cards={3} />;
}
