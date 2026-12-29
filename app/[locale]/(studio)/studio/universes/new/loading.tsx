import { getTranslations } from "next-intl/server";
import { CenteredCardSkeleton } from "@/app/studio-skeletons";

export default async function NewUniverseLoading() {
  const t = await getTranslations("studio");
  return <CenteredCardSkeleton label={t("loading")} wide />;
}
