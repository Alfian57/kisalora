import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import type { PlaceNodeItem } from "@/modules/world/place-contracts";
import { listLocationConnections } from "@/modules/world/places";
import { getUniverseConnections } from "@/modules/universe/connections";
import { referenceData } from "../reference-data";
import { CreativeWorkspaceSkeleton } from "../workspace-skeleton";
import { PlacesWorkspace } from "./places-workspace";

export const instant = false;

export default async function PlacesPage({ params, searchParams }: PageProps<"/[locale]/studio/universes/[id]/places">) {
  const [{ id }, search, t] = await Promise.all([params, searchParams, getTranslations("studio")]);
  const { ownerId, path, isOwner, editable, creativeConfig, refs, stories, images, plan, provider } = await referenceData(id);
  const [connections, universeConnections] = await Promise.all([
    listLocationConnections(ownerId, id),
    getUniverseConnections(ownerId, id, path),
  ]);

  const latestLocations = new Map<string, (typeof refs.locations)[number]>();
  for (const row of refs.locations) {
    latestLocations.set(row.id, row);
  }

  const latestCharacters = new Map<string, string>();
  for (const row of refs.characters) {
    latestCharacters.set(row.id, row.name);
  }

  const places: PlaceNodeItem[] = Array.from(latestLocations.values()).map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    imageId: row.imageId,
    referenceImageIds: [...new Set([
      ...(row.details.referenceImageIds ?? []),
      ...(row.imageId ? [row.imageId] : []),
    ])].slice(0, 6),
    approved: Boolean(row.approvedAt),
    version: row.version,
    versionId: row.versionId,
    versionRevision: row.revision,
    details: row.details,
    placeProfile: row.placeProfile,
    placeRevision: row.placeRevision,
    mapX: row.mapX,
    mapY: row.mapY,
  }));

  const characters = Array.from(latestCharacters, ([value, label]) => ({ value, label }));

  const initialPlaceId = typeof search.place === "string" ? search.place : undefined;
  const initialConnectionId = typeof search.connection === "string" ? search.connection : undefined;

  return (
    <Suspense fallback={<CreativeWorkspaceSkeleton label={t("loading")} />}>
      <PlacesWorkspace
        universeId={id}
        path={path}
        isOwner={isOwner}
        editable={editable}
        creativeConfig={creativeConfig}
        connectionsByPlace={universeConnections.byPlace}
        initialPlaceId={initialPlaceId}
        initialConnectionId={initialConnectionId}
        initialPlaces={places}
        initialConnections={connections}
        characters={characters}
        stories={stories}
        images={images}
        planCode={plan.code}
        limits={plan.limits}
        provider={provider}
      />
    </Suspense>
  );
}
