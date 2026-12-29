import { getTranslations } from "next-intl/server";
import { HubPageSkeleton } from "@/app/studio-skeletons";

export default async function AdminLoading() {
  const t = await getTranslations("admin");
  return <HubPageSkeleton label={t("loading")} variant="dashboard" />;
}
