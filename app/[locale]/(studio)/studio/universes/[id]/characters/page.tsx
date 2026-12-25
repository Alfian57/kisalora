import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { referenceSlots } from "@/db/schema";
import { listCharacterHistory } from "@/modules/story/character-history";
import { browseCharacterPage, characterBrowseQuery } from "@/modules/story/references";
import { listCharacterRelationships } from "@/modules/story/relationships";
import { getUniverseConnections } from "@/modules/universe/connections";
import { referenceData } from "../reference-data";
import { CharacterDesk } from "./character-desk";
import { CreativeWorkspaceSkeleton } from "../workspace-skeleton";

export const instant = false;

export default async function CharactersPage({ params, searchParams }: PageProps<"/[locale]/studio/universes/[id]/characters">) {
  const [{ id }, search, t] = await Promise.all([params, searchParams, getTranslations("studio")]);
  const query = characterBrowseQuery.safeParse({ q: search.q, cursor: search.cursor });
  const validQuery = query.success ? query.data : characterBrowseQuery.parse({});
  const {
    ownerId, refs, path, usage, isOwner, editable, images, stories, plan, provider,
    creativeConfig, universeRevision,
  } = await referenceData(id);
  const [page, relationships, connections] = await Promise.all([
    browseCharacterPage(ownerId, id, validQuery),
    listCharacterRelationships(ownerId, id),
    getUniverseConnections(ownerId, id, path),
  ]);
  const initialCharacterId = typeof search.character === "string" && search.character
    ? search.character
    : refs.characters[0]?.id ?? "";
  const initialHistory = initialCharacterId && refs.characters.some((c) => c.id === initialCharacterId)
    ? await listCharacterHistory(ownerId, initialCharacterId)
    : [];
  const initialTab = typeof search.tab === "string" ? search.tab : "";

  return (
    <Suspense fallback={<CreativeWorkspaceSkeleton label={t("loading")} />}>
      <CharacterDesk
        initialVersion={typeof search.version === "string" ? search.version : ""}
        initialTab={initialTab}
        initialHistory={initialHistory}
        relationships={relationships}
        planCode={plan.code}
        limits={plan.limits}
        provider={provider}
        creativeConfig={creativeConfig}
        universeRevision={universeRevision}
        connectionsByCharacter={connections.byCharacter}
        {...{ id, path, usage, isOwner, editable, images, stories }}
        people={refs.characters}
        browserIds={page.ids}
        nextCursor={page.nextCursor}
        browserTotal={page.total}
        slots={[...referenceSlots]}
        initial={initialCharacterId}
      />
    </Suspense>
  );
}
