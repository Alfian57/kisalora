import { and, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import {
  characters, characterVersions, locations, stories, storedImages, worldRecords, worldRecordVersions,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { castIds, type CharacterProfile, type ShotProduction } from "./production";

export const invalidReference = () => new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
type OptionalId = string | null | undefined;
type Media = "audio" | "image" | "video" | "visual";
type Links = {
  characters?: OptionalId[]; stories?: OptionalId[]; locations?: OptionalId[]; records?: OptionalId[];
  regionId?: OptionalId;
  media?: Partial<Record<Media, OptionalId[]>>;
};

function ids(values: OptionalId[] = []) {
  return [...new Set(values.filter((id): id is string => Boolean(id)))];
}

// Validate the entire version in the same transaction as its write.
export async function checkLinks(tx: Transaction, universeId: string, links: Links) {
  if (links.regionId) {
    const [region] = await tx.select({ id: worldRecords.id }).from(worldRecords).where(and(
      eq(worldRecords.id, links.regionId), eq(worldRecords.kind, "region"), eq(worldRecords.universeId, universeId), isNull(worldRecords.archivedAt),
    ));
    if (!region) throw invalidReference();
  }
  const people = ids(links.characters);
  const places = ids(links.locations);
  const episodes = ids(links.stories);
  const records = ids(links.records);
  if (people.length && (await tx.select({ id: characters.id }).from(characters).where(and(
    eq(characters.universeId, universeId), inArray(characters.id, people),
  ))).length !== people.length) throw invalidReference();
  if (places.length && (await tx.select({ id: locations.id }).from(locations).where(and(
    eq(locations.universeId, universeId), inArray(locations.id, places),
  ))).length !== places.length) throw invalidReference();
  if (episodes.length && (await tx.select({ id: stories.id }).from(stories).where(and(
    eq(stories.universeId, universeId), inArray(stories.id, episodes), isNull(stories.deletedAt),
  ))).length !== episodes.length) throw invalidReference();
  if (records.length && (await tx.select({ id: worldRecords.id }).from(worldRecords).where(and(
    eq(worldRecords.universeId, universeId), inArray(worldRecords.id, records), isNull(worldRecords.archivedAt),
  ))).length !== records.length) throw invalidReference();

  for (const [kind, values] of Object.entries(links.media ?? {})) {
    const media = ids(values);
    if (!media.length) continue;
    const rows = await tx.select({ kind: storedImages.assetType }).from(storedImages).where(and(
      eq(storedImages.universeId, universeId), inArray(storedImages.id, media), isNotNull(storedImages.approvedAt),
      isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt),
    ));
    if (rows.length !== media.length || rows.some((row) => kind === "visual" ? row.kind === "audio" : row.kind !== kind)) {
      throw invalidReference();
    }
  }
}

export async function checkCharacter(tx: Transaction, universeId: string, _id: string, input: {
  profile?: CharacterProfile; slots?: Record<string, string>; imageId: string | null;
}) {
  const { profile, slots, imageId } = input;
  await checkLinks(tx, universeId, {
    stories: (profile?.states ?? []).map((state) => state.storyId),
    media: {
      image: [
        imageId,
        ...(profile?.referenceImageIds ?? []),
        ...Object.values(slots ?? {}),
        ...(profile?.gallery ?? []).flatMap((item) => [item.imageId, ...(item.referenceImageIds ?? [])]),
      ],
      video: [profile?.videoIdAssetId],
    },
  });
}

export async function checkProduction(tx: Transaction, universeId: string, shot: {
  characterVersionId: string | null; production?: ShotProduction;
}) {
  const cast = castIds(shot);
  const production = shot.production ?? {};
  const props = production.props ?? [];
  if (cast.length) {
    const rows = await tx.select({ id: characterVersions.characterId }).from(characterVersions)
      .innerJoin(characters, eq(characters.id, characterVersions.characterId)).where(and(
        eq(characters.universeId, universeId), inArray(characterVersions.id, cast), isNotNull(characterVersions.approvedAt),
      ));
    if (new Set(rows.map((row) => row.id)).size !== cast.length) throw invalidReference();
  }
  if (props.length) {
    const rows = await tx.select({ id: worldRecords.id }).from(worldRecords)
      .innerJoin(worldRecordVersions, eq(worldRecordVersions.recordId, worldRecords.id)).where(and(
        eq(worldRecords.universeId, universeId), eq(worldRecords.kind, "prop"), isNull(worldRecords.archivedAt),
        inArray(worldRecordVersions.id, props.map((prop) => prop.versionId)), isNotNull(worldRecordVersions.approvedAt),
      ));
    if (new Set(rows.map((row) => row.id)).size !== props.length) throw invalidReference();
  }
  if (production.status === "approved" && !production.pictureId && !production.videoId) throw invalidReference();
  await checkLinks(tx, universeId, {
    characters: props.map((prop) => prop.ownerId),
    media: {
      image: [production.pictureId],
      video: [production.videoId, ...(production.videoReferenceIds ?? [])],
      visual: production.takeIds,
    },
  });
  const previewRefs: Array<{ id: string; kind: "image" | "video" }> = [];
  if (production.previewPictureId) previewRefs.push({ id: production.previewPictureId, kind: "image" });
  if (production.previewVideoId) previewRefs.push({ id: production.previewVideoId, kind: "video" });
  if (previewRefs.length > 0) {
    const previewIds = [...new Set(previewRefs.map((r) => r.id))];
    const rows = await tx.select({ id: storedImages.id, kind: storedImages.assetType }).from(storedImages).where(and(
      eq(storedImages.universeId, universeId),
      inArray(storedImages.id, previewIds),
      isNotNull(storedImages.readyAt),
      isNull(storedImages.archivedAt),
    ));
    const kindById = new Map(rows.map((r) => [r.id, r.kind]));
    for (const ref of previewRefs) {
      if (kindById.get(ref.id) !== ref.kind) throw invalidReference();
    }
  }
}

export async function checkEpisode(tx: Transaction, universeId: string, input: {
  season?: number | null; episode?: number | null;
}, except?: string) {
  if (!input.season && !input.episode) return;
  if (!input.season || !input.episode) throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  const [duplicate] = await tx.select({ id: stories.id }).from(stories).where(and(
    eq(stories.universeId, universeId), eq(stories.season, input.season), eq(stories.episode, input.episode),
    isNull(stories.deletedAt), except ? ne(stories.id, except) : undefined,
  ));
  if (duplicate) throw new ApiError(409, "DUPLICATE_EPISODE", "errors.validation");
}
