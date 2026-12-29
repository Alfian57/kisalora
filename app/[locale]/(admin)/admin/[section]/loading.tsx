import { getTranslations } from "next-intl/server";
import { HubPageSkeleton } from "@/app/studio-skeletons";

export default async function AdminSectionLoading() {
  const t = await getTranslations("admin");
  return <HubPageSkeleton label={t("loading")} variant="table" tabs={3} cols={5} rows={6} />;
}
