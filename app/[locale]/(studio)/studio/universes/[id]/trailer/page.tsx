import { getTranslations } from "next-intl/server";
import { mediaIndex } from "@/modules/asset/service";
import { listStories } from "@/modules/story/service";
import { listUniverseTrailers } from "@/modules/trailer/service";
import { ownedUniverse } from "../owned-universe";
import { TrailerStudio } from "./trailer-studio";

export const instant = false;

export default async function TrailerStudioPage({
  params,
}: PageProps<"/[locale]/studio/universes/[id]/trailer">) {
  const [{ id }, t] = await Promise.all([params, getTranslations("trailer")]);
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  const editable = role !== "reviewer" && !universe.archivedAt;

  const [trailers, assets, stories] = await Promise.all([
    listUniverseTrailers(ownerId, id),
    mediaIndex(ownerId, id),
    listStories(ownerId, id),
  ]);

  const visualCount = assets.filter((a) => !a.archivedAt && (a.assetType === "video" || a.assetType === "image")).length;
  const audioCount = assets.filter((a) => !a.archivedAt && a.assetType === "audio").length;

  return (
    <TrailerStudio
      universeId={id}
      universeName={universe.name}
      path={path}
      editable={editable}
      visualCount={visualCount}
      audioCount={audioCount}
      stories={stories.map((s) => ({ id: s.id, title: s.title }))}
      initialTrailers={trailers}
      heading={t("title")}
    />
  );
}
