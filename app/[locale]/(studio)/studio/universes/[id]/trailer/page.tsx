import { getTranslations } from "next-intl/server";
import { parsePageParam } from "@/lib/pagination";
import { mediaIndex } from "@/modules/asset/service";
import { listStories } from "@/modules/story/service";
import { listUniverseTrailersPage } from "@/modules/trailer/service";
import { ownedUniverse } from "../owned-universe";
import { TrailerStudio } from "./trailer-studio";

export const instant = false;

export default async function TrailerStudioPage({
  params,
  searchParams,
}: PageProps<"/[locale]/studio/universes/[id]/trailer">) {
  const [{ id }, search, t] = await Promise.all([params, searchParams, getTranslations("trailer")]);
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  const editable = role !== "reviewer" && !universe.archivedAt;
  const page = parsePageParam(search.page, 1);

  const [trailersPage, assets, stories] = await Promise.all([
    listUniverseTrailersPage(ownerId, id, { page, limit: 10 }),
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
      initialTrailers={trailersPage.items}
      pagination={{
        page: trailersPage.page,
        totalPages: trailersPage.totalPages,
        total: trailersPage.total,
        limit: trailersPage.limit,
      }}
      heading={t("title")}
    />
  );
}
