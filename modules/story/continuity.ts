import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import { characters, storedImages, characterVersions, generationQuotes, locations, locationVersions, shots, scenes, stories, storyAcknowledgments, universes, worldRecords, worldRecordVersions } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { sceneStateFields } from "./schemas";

import { castIds, type ContinuityWarning } from "./production";
import { buildPrompt } from "./prompt";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export async function shotContinuity(tx: Transaction, ownerId: string, universeId: string, shotId: string, advanced: boolean) {
  const [current] = await tx.select({
    shot: shots,
    scene: scenes,
    story: stories,
    universe: {
      name: universes.name,
      genre: universes.genre,
      creativeConfig: universes.creativeConfig,
    },
  }).from(shots)
    .innerJoin(scenes, eq(scenes.id, shots.sceneId)).innerJoin(stories, eq(stories.id, scenes.storyId))
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(shots.id, shotId), eq(stories.universeId, universeId), eq(universes.ownerUserId, ownerId),
      isNull(shots.deletedAt), isNull(scenes.deletedAt), isNull(stories.deletedAt), isNull(universes.deletedAt)));
  if (!current) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const { shot, scene, story, universe } = current;
  const [location] = scene.locationVersionId ? await tx.select({ id: locationVersions.id, locationId: locations.id, name: locations.name, imageId: locationVersions.imageId,
    description: locationVersions.description, details: locationVersions.details }).from(locationVersions)
    .innerJoin(locations, eq(locations.id, locationVersions.locationId)).where(and(eq(locations.universeId, universeId),
      eq(locationVersions.id, scene.locationVersionId), isNotNull(locationVersions.approvedAt))) : [];
  const ids = castIds(shot);
  const rows = ids.length ? await tx.select({ version: characterVersions, name: characters.name }).from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .where(and(inArray(characterVersions.id, ids), eq(characters.universeId, universeId), isNotNull(characterVersions.approvedAt))) : [];
  const cast = rows.map(({ version, name }) => ({ ...version, name })).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  const [sameEpisode] = advanced ? await tx.select().from(scenes).where(and(eq(scenes.storyId, story.id),
    lt(scenes.position, scene.position), isNull(scenes.deletedAt))).orderBy(desc(scenes.position)).limit(1) : [];
  const [priorEpisode] = !sameEpisode && advanced && story.season && story.episode
    ? await tx.select({ scene: scenes }).from(scenes).innerJoin(stories, eq(stories.id, scenes.storyId))
      .where(and(eq(stories.universeId, universeId), isNull(stories.deletedAt), isNull(scenes.deletedAt),
        or(lt(stories.season, story.season), and(eq(stories.season, story.season), lt(stories.episode, story.episode)))))
      .orderBy(desc(stories.season), desc(stories.episode), desc(scenes.position)).limit(1)
    : [];
  const previous = sameEpisode ?? priorEpisode?.scene;
  const [previousShot] = advanced ? await tx.select().from(shots).where(and(
    eq(shots.sceneId, scene.id), lt(shots.position, shot.position), isNull(shots.deletedAt),
  )).orderBy(desc(shots.position)).limit(1) : [];
  const [previousEnd] = previous && !previousShot ? await tx.select().from(shots).where(and(
    eq(shots.sceneId, previous.id), isNull(shots.deletedAt),
  )).orderBy(desc(shots.position)).limit(1) : [];
  const prior = previousShot ?? previousEnd;
  const latest = advanced && cast.length ? await tx.selectDistinctOn([characterVersions.characterId], {
    id: characterVersions.id, characterId: characterVersions.characterId, version: characterVersions.version,
  }).from(characterVersions).where(and(inArray(characterVersions.characterId, cast.map((person) => person.characterId)),
    isNotNull(characterVersions.approvedAt))).orderBy(characterVersions.characterId, desc(characterVersions.version)) : [];
  const propIds = shot.production.props?.map((item) => item.versionId) ?? [];
  const props = propIds.length ? await tx.select({ version: worldRecordVersions, active: worldRecords.activeVersion,
    archivedAt: worldRecords.archivedAt }).from(worldRecordVersions)
    .innerJoin(worldRecords, eq(worldRecords.id, worldRecordVersions.recordId)).where(and(
      eq(worldRecords.universeId, universeId), inArray(worldRecordVersions.id, propIds), isNotNull(worldRecordVersions.approvedAt),
    )).orderBy(worldRecordVersions.id) : [];
  const holders = [...(prior?.production.props ?? []), ...(shot.production.props ?? [])]
    .flatMap((item) => item.ownerId ? [item.ownerId] : []);
  const names = holders.length ? await tx.select({ id: characters.id, name: characters.name }).from(characters)
    .where(and(eq(characters.universeId, universeId), inArray(characters.id, holders))) : [];
  const media = [shot.production.videoId, shot.production.pictureId, ...shot.production.takeIds ?? [], ...props.map(({ version }) => version.referenceId), ...cast.map((member) => member.imageId), location?.imageId]
    .filter((value): value is string => Boolean(value));
  const archived = media.length ? await tx.select({ id: storedImages.id }).from(storedImages)
    .where(and(eq(storedImages.universeId, universeId), inArray(storedImages.id, media), isNotNull(storedImages.archivedAt)))
    .orderBy(storedImages.id) : [];
  const [latestLocation] = advanced && location ? await tx.select({ id: locationVersions.id }).from(locationVersions)
    .where(and(eq(locationVersions.locationId, location.locationId), isNotNull(locationVersions.approvedAt)))
    .orderBy(desc(locationVersions.version)).limit(1) : [];
  const [style] = await tx.select({ title: worldRecordVersions.title, description: worldRecordVersions.description,
    details: worldRecordVersions.details, versionId: worldRecordVersions.id,
  }).from(worldRecords).innerJoin(worldRecordVersions, and(eq(worldRecordVersions.recordId, worldRecords.id),
    eq(worldRecordVersions.version, worldRecords.activeVersion))).where(and(eq(worldRecords.universeId, universeId),
    eq(worldRecords.kind, "style"), isNull(worldRecords.archivedAt))).orderBy(desc(worldRecords.createdAt), desc(worldRecords.id)).limit(1);
  const stamp = hash([2, prior?.id, prior?.revision, archived, props.map(({ active, archivedAt }) => [active, archivedAt]), style?.versionId, shot.revision, scene.revision, story.revision, previous?.id, previous?.revision, latest, latestLocation?.id, advanced]);
  const existing = await tx.select({ id: storyAcknowledgments.warningId }).from(storyAcknowledgments)
    .where(and(eq(storyAcknowledgments.ownerId, ownerId), eq(storyAcknowledgments.shotId, shotId)));
  const acknowledged = new Set(existing.map(({ id }) => id));
  const warnings: ContinuityWarning[] = [];
  function warn(code: ContinuityWarning["code"], before?: string, after?: string, subject?: string) {
    const id = hash([shotId, stamp, code, before, after, subject]);
    warnings.push({ id, code, before, after, acknowledged: acknowledged.has(id) });
  }
  if (!location) warn("missingLocation");
  if (!cast.length) warn("missingCharacter");
  if (latestLocation && latestLocation.id !== location?.id) warn("staleLocation");
  if (archived.length) warn("archivedMedia");
  for (const person of cast) {
    const current = latest.find(({ characterId }) => characterId === person.characterId);
    if (current && current.id !== person.id) warn("staleCharacter", person.name + " v" + person.version, "v" + current.version, person.id);
  }
  for (const { version, active, archivedAt } of props) {
    if (archivedAt || (advanced && active !== version.version)) {
      warn("staleProp", version.title + " v" + version.version, archivedAt ? "—" : "v" + active, version.id);
    }
    const prev = prior?.production.props?.find((item) => item.versionId === version.id);
    const next = shot.production.props?.find((item) => item.versionId === version.id);
    if (!prev || !next || (!previousShot && scene.transition)) continue;
    const describe = (item: typeof prev) => [version.title, names.find(({ id }) => id === item.ownerId)?.name, item.condition]
      .filter(Boolean).join(" · ");
    if (prev.ownerId !== next.ownerId || prev.condition !== next.condition) warn("props", describe(prev), describe(next), version.id);
  }
  if (previous && !scene.transition) {
    if (scene.locationVersionId && previous.locationVersionId && scene.locationVersionId !== previous.locationVersionId) warn("locationChanged");
    for (const field of sceneStateFields) {
      const before = previous.after[field]?.trim();
      const after = scene.before[field]?.trim();
      if (before && after && before.toLowerCase() !== after.toLowerCase()) warn(field, before, after);
    }
  }
  const prompt = buildPrompt(
    shot,
    scene,
    story,
    cast,
    location,
    props.map(({ version }) => version).sort((a, b) => propIds.indexOf(a.id) - propIds.indexOf(b.id)),
    style,
    {
      name: universe.name,
      genre: universe.genre,
      visualStyleDirective: universe.creativeConfig?.visualStyleDirective,
    },
  );
  return { stamp, warnings, prompt };
}

export async function acknowledgeShotQuote(
  tx: Transaction, quote: Pick<typeof generationQuotes.$inferSelect, "ownerUserId" | "universeId" | "shotId" | "contextDigest">,
  acknowledgedIds: string[], advanced: boolean,
) {
  if (!quote.shotId) return;
  const context = await shotContinuity(tx, quote.ownerUserId, quote.universeId, quote.shotId, advanced);
  if (context.stamp !== quote.contextDigest) throw new ApiError(409, "QUOTE_EXPIRED", "errors.quoteExpired");
  const required = context.warnings.filter((warning) => !warning.acknowledged);
  if (required.some((warning) => !acknowledgedIds.includes(warning.id))) {
    throw new ApiError(422, "CONTINUITY_WARNING", "errors.validation");
  }
  if (required.length) await tx.insert(storyAcknowledgments).values(required.map(({ id }) => ({
    ownerId: quote.ownerUserId, shotId: quote.shotId!, warningId: id,
  }))).onConflictDoNothing();
}
