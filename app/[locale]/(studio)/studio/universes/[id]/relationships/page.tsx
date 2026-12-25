import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import type { GraphCharacterNode } from "@/modules/story/relationship-contracts";
import { listCharacterRelationships } from "@/modules/story/relationships";
import { getUniverseConnections } from "@/modules/universe/connections";
import { referenceData } from "../reference-data";
import { CreativeWorkspaceSkeleton } from "../workspace-skeleton";
import { RelationshipWorkspace } from "./relationship-workspace";

export const instant = false;

export default async function RelationshipsPage({ params, searchParams }: PageProps<"/[locale]/studio/universes/[id]/relationships">) {
  const [{ id }, search, t] = await Promise.all([params, searchParams, getTranslations("studio")]);
  const { ownerId, path, editable, creativeConfig, refs, stories } = await referenceData(id);
  const [relationships, connections] = await Promise.all([
    listCharacterRelationships(ownerId, id),
    getUniverseConnections(ownerId, id, path),
  ]);

  const latestByCharacter = new Map<string, (typeof refs.characters)[number]>();
  for (const row of refs.characters) {
    latestByCharacter.set(row.id, row);
  }

  const characters: GraphCharacterNode[] = Array.from(latestByCharacter.values()).map((row) => ({
    id: row.id,
    name: row.name,
    role: row.profile.role ?? "",
    identity: row.identity,
    imageId: row.imageId ?? row.slots[0]?.assetId ?? null,
    approved: Boolean(row.approvedAt),
    version: row.version,
    persona: row.persona,
    personaRevision: row.personaRevision,
    graphX: row.graphX,
    graphY: row.graphY,
  }));

  const initialCharacterId = typeof search.character === "string" ? search.character : undefined;
  const initialRelationshipId = typeof search.relationship === "string" ? search.relationship : undefined;

  return (
    <Suspense fallback={<CreativeWorkspaceSkeleton label={t("loading")} />}>
      <RelationshipWorkspace
        universeId={id}
        path={path}
        editable={editable}
        creativeConfig={creativeConfig}
        connectionsByCharacter={connections.byCharacter}
        initialCharacterId={initialCharacterId}
        initialRelationshipId={initialRelationshipId}
        characters={characters}
        initialRelationships={relationships}
        stories={stories}
      />
    </Suspense>
  );
}
