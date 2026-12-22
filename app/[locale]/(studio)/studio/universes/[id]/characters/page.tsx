import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { referenceSlots } from "@/db/schema";
import { browseCharacterPage, characterBrowseQuery } from "@/modules/story/references";
import { referenceData } from "../reference-data";
import { CharacterDesk } from "./character-desk";
import { CreativeWorkspaceSkeleton } from "../workspace-skeleton";

export const instant = false;

export default async function CharactersPage({ params, searchParams }: PageProps<"/[locale]/studio/universes/[id]/characters">) {
  const [{ id }, search, t] = await Promise.all([params, searchParams, getTranslations("studio")]);
  const query = characterBrowseQuery.safeParse({ q: search.q, cursor: search.cursor });
  const validQuery = query.success ? query.data : characterBrowseQuery.parse({});
  const { ownerId, refs, path, usage, editable, images, stories } = await referenceData(id);
  const page = await browseCharacterPage(ownerId, id, validQuery);
  return <Suspense fallback={<CreativeWorkspaceSkeleton label={t("loading")} />}><CharacterDesk key={String(search.character ?? "")+String(search.version ?? "")} initialVersion={typeof search.version === "string" ? search.version : ""}
    {...{ id, path, usage, editable, images, stories }} people={refs.characters} browserIds={page.ids} nextCursor={page.nextCursor} browserTotal={page.total}
    slots={[...referenceSlots]} initial={typeof search.character === "string" ? search.character : ""} /></Suspense>;
}
