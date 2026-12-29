import { getTranslations } from "next-intl/server";
import { AppShellSkeleton } from "@/app/studio-skeletons";

export default async function Loading() {
  const t = await getTranslations("navigation");
  return <AppShellSkeleton label={t("loading")} variant="minimal" />;
}
