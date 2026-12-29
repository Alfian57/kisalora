import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { browseWorldPage, listWorldRecords, worldBrowseQuery } from "@/modules/world/service";
import { getUniverseConnections } from "@/modules/universe/connections";
import { referenceData } from "../reference-data";
import { WorldRecords } from "./world-records";
import { CreativeWorkspaceSkeleton } from "../workspace-skeleton";

export const instant = false;

export default async function WorldPage({ params, searchParams }: PageProps<"/[locale]/studio/universes/[id]/world">) {
  const [{ id }, search, t] = await Promise.all([params, searchParams, getTranslations("studio")]);
  const { ownerId, refs, ...desk } = await referenceData(id);
  const parsed = worldBrowseQuery.safeParse({
    q: search.q,
    kind: search.kind,
    cursor: search.cursor,
    page: search.page,
  });
  const query = parsed.success ? parsed.data : worldBrowseQuery.parse({});
  const [records, page, connections] = await Promise.all([
    listWorldRecords(ownerId, id),
    browseWorldPage(ownerId, id, query),
    getUniverseConnections(ownerId, id, desk.path),
  ]);
  const people = new Map(refs.characters.map((row) => [row.id, row.name]));
  const selected = search.location ?? search.record;
  return (
    <Suspense fallback={<CreativeWorkspaceSkeleton label={t("loading")} />}>
      <WorldRecords
        {...desk}
        id={id}
        records={records}
        locations={refs.locations}
        connectionsByWorld={connections.byWorldRecord}
        connectionsByPlace={connections.byPlace}
        people={Array.from(people, ([value, label]) => ({ value, label }))}
        initial={typeof selected === "string" ? selected : ""}
        browserItems={page.items}
        browserCounts={page.counts}
        browserTotal={page.total}
        browserPage={page.page}
        browserTotalPages={page.totalPages}
        browserLimit={page.limit}
      />
    </Suspense>
  );
}
