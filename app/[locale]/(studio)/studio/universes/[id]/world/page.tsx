import { Suspense } from "react";
import { browseWorldPage, listWorldRecords, worldBrowseQuery } from "@/modules/world/service";
import { referenceData } from "../reference-data";
import { WorldRecords } from "./world-records";

export const instant = false;

export default async function WorldPage({ params, searchParams }: PageProps<"/[locale]/studio/universes/[id]/world">) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const { ownerId, refs, ...desk } = await referenceData(id);
  const parsed = worldBrowseQuery.safeParse({ q: search.q, cursor: search.cursor });
  const query = parsed.success ? parsed.data : worldBrowseQuery.parse({});
  const [records, page] = await Promise.all([listWorldRecords(ownerId, id), browseWorldPage(ownerId, id, query)]);
  const people = new Map(refs.characters.map((row) => [row.id, row.name]));
  const selected = search.location ?? search.record;
  return <Suspense fallback={null}><WorldRecords key={String(selected ?? "")} {...desk} id={id} records={records} locations={refs.locations}
    people={Array.from(people, ([value, label]) => ({ value, label }))} initial={typeof selected === "string" ? selected : ""}
    browserItems={page.items} browserCounts={page.counts} browserTotal={page.total} nextCursor={page.nextCursor} /></Suspense>;
}
