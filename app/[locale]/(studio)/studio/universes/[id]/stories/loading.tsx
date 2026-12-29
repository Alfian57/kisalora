import { getTranslations } from "next-intl/server";
import { CreativeWorkspaceSkeleton } from "../workspace-skeleton";

export default async function StoriesLoading() {
  const t = await getTranslations("studio");
  return <CreativeWorkspaceSkeleton label={t("loading")} variant="two-col" />;
}
