import { getTranslations } from "next-intl/server";
import { SequencerWorkspaceSkeleton } from "@/app/studio-skeletons";

export default async function SequencerLoading() {
  const t = await getTranslations("studio");
  return <SequencerWorkspaceSkeleton label={t("loading")} />;
}
