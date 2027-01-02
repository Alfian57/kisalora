import { Suspense } from "react";
import { getMessages, getTranslations } from "next-intl/server";
import { referenceSlots } from "@/db/schema";
import { listCharacterHistory } from "@/modules/story/character-history";
import { browseCharacterPage, characterBrowseQuery } from "@/modules/story/references";
import { listCharacterRelationships } from "@/modules/story/relationships";
import { getUniverseConnections } from "@/modules/universe/connections";
import { listVoiceProfiles } from "@/modules/voice/service";
import { referenceData } from "../reference-data";
import { CharacterDesk } from "./character-desk";
import { VoiceProfilesPanel } from "./voice-profiles-panel";
import { CreativeWorkspaceSkeleton } from "../workspace-skeleton";

export const instant = false;

export default async function CharactersPage({ params, searchParams }: PageProps<"/[locale]/studio/universes/[id]/characters">) {
  const [{ id }, search, t, messages] = await Promise.all([params, searchParams, getTranslations("studio"), getMessages()]);
  const query = characterBrowseQuery.safeParse({ q: search.q, cursor: search.cursor, page: search.page });
  const validQuery = query.success ? query.data : characterBrowseQuery.parse({});
  const {
    ownerId, refs, path, usage, isOwner, editable, images, videos, stories, plan, provider, aiCapabilities,
    creativeConfig, universeRevision,
  } = await referenceData(id);
  const [page, relationships, connections, voiceData] = await Promise.all([
    browseCharacterPage(ownerId, id, validQuery),
    listCharacterRelationships(ownerId, id),
    getUniverseConnections(ownerId, id, path),
    listVoiceProfiles(ownerId, id),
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
        aiCapabilities={aiCapabilities}
        creativeConfig={creativeConfig}
        universeRevision={universeRevision}
        connectionsByCharacter={connections.byCharacter}
        {...{ id, path, usage, isOwner, editable, images, videos, stories }}
        people={refs.characters}
        browserIds={page.ids}
        browserPage={page.page}
        browserTotalPages={page.totalPages}
        browserLimit={page.limit}
        browserTotal={page.total}
        slots={[...referenceSlots]}
        initial={initialCharacterId}
      />
      <VoiceProfilesPanel
        universeId={id}
        copy={messages.voiceProfiles}
        catalog={voiceData.catalog}
        characters={Array.from(new Map(refs.characters.map((c) => [c.id, c.name])), ([charId, charName]) => ({
          id: charId,
          name: charName,
        }))}
        editable={editable}
        initialProfiles={voiceData.items.map((p) => ({
          id: p.id,
          name: p.name,
          code: p.code,
          activeVersionId: p.activeVersionId,
          characters: p.characters,
          versions: p.versions.map((v) => ({
            id: v.id,
            version: v.version,
            providerVoiceId: v.providerVoiceId,
            language: v.language,
            pace: v.pace,
            style: v.style,
            notes: v.notes,
            pitch: v.pitch,
            approvedAt: v.approvedAt?.toISOString() ?? null,
          })),
        }))}
      />
    </Suspense>
  );
}
