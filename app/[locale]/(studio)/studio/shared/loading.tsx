import { getTranslations } from "next-intl/server";
import { ProjectHubSkeleton } from "../hub/project-hub-skeleton";

export default async function SharedLoading() {
  const t = await getTranslations("studio");
  return <ProjectHubSkeleton label={t("loading")} showHero={false} />;
}
