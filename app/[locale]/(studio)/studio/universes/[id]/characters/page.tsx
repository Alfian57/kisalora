import { Suspense } from "react";
import { referenceSlots } from "@/db/schema";
import { browseCharacterPage, characterBrowseQuery } from "@/modules/story/references";
import { referenceData } from "../reference-data";
import { CharacterDesk } from "./character-desk";

export const instant = false;

export default async function CharactersPage({ params, searchParams }: PageProps<"/[locale]/studio/universes/[id]/characters">) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const query = characterBrowseQuery.safeParse({ q: search.q, cursor: search.cursor });
  const validQuery = query.success ? query.data : characterBrowseQuery.parse({});
  const { ownerId, refs, path, usage, editable, images, stories } = await referenceData(id);
  const page = await browseCharacterPage(ownerId, id, validQuery);
  return <Suspense fallback={null}><CharacterDesk key={String(search.character ?? "")+String(search.version ?? "")} initialVersion={typeof search.version === "string" ? search.version : ""}
    {...{ id, path, usage, editable, images, stories }} people={refs.characters} browserIds={page.ids} nextCursor={page.nextCursor} browserTotal={page.total}
    slots={[...referenceSlots]} initial={typeof search.character === "string" ? search.character : ""} /></Suspense>;
}
