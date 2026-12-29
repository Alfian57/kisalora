import { getTranslations } from "next-intl/server";
import { HubPageSkeleton } from "@/app/studio-skeletons";

export default async function CollaborationLoading() {
  const t = await getTranslations("studio");
  return <HubPageSkeleton label={t("loading")} variant="list" rows={5} />;
}
