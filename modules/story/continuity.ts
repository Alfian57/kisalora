import { createHash } from "node:crypto";
import { and, desc, eq, isNotNull, isNull, lt } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import { characterVersions, generationQuotes, locationVersions, shots, scenes, stories, storyAcknowledgments, universes, worldRecords, worldRecordVersions } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { sceneStateFields } from "./schemas";

type WarningCode = "missingLocation" | "missingCharacter" | "staleCharacter" | "staleLocation" | "locationChanged" | typeof sceneStateFields[number];
type Warning = { id: string; code: WarningCode; before?: string; after?: string; acknowledged: boolean };

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export async function shotContinuity(tx: Transaction, ownerId: string, universeId: string, shotId: string, advanced: boolean) {
  const [current] = await tx.select({ shot: shots, scene: scenes, story: stories }).from(shots)
    .innerJoin(scenes, eq(scenes.id, shots.sceneId)).innerJoin(stories, eq(stories.id, scenes.storyId))
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(shots.id, shotId), eq(stories.universeId, universeId), eq(universes.ownerUserId, ownerId),
      isNull(shots.deletedAt), isNull(scenes.deletedAt), isNull(stories.deletedAt), isNull(universes.deletedAt)));
  if (!current) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const { shot, scene, story } = current;
  const [location] = scene.locationVersionId ? await tx.select().from(locationVersions)
    .where(and(eq(locationVersions.id, scene.locationVersionId), isNotNull(locationVersions.approvedAt))) : [];
  const [character] = shot.characterVersionId ? await tx.select().from(characterVersions)
    .where(and(eq(characterVersions.id, shot.characterVersionId), isNotNull(characterVersions.approvedAt))) : [];
  const [previous] = advanced ? await tx.select().from(scenes).where(and(eq(scenes.storyId, story.id),
    lt(scenes.position, scene.position), isNull(scenes.deletedAt))).orderBy(desc(scenes.position)).limit(1) : [];
  const [latestCharacter] = advanced && character ? await tx.select({ id: characterVersions.id }).from(characterVersions)
    .where(and(eq(characterVersions.characterId, character.characterId), isNotNull(characterVersions.approvedAt)))
    .orderBy(desc(characterVersions.version)).limit(1) : [];
  const [latestLocation] = advanced && location ? await tx.select({ id: locationVersions.id }).from(locationVersions)
    .where(and(eq(locationVersions.locationId, location.locationId), isNotNull(locationVersions.approvedAt)))
    .orderBy(desc(locationVersions.version)).limit(1) : [];
  const [style] = await tx.select({ title: worldRecordVersions.title, description: worldRecordVersions.description,
    details: worldRecordVersions.details, versionId: worldRecordVersions.id,
  }).from(worldRecords).innerJoin(worldRecordVersions, and(eq(worldRecordVersions.recordId, worldRecords.id),
    eq(worldRecordVersions.version, worldRecords.activeVersion))).where(and(eq(worldRecords.universeId, universeId),
    eq(worldRecords.kind, "style"), isNull(worldRecords.archivedAt))).orderBy(desc(worldRecords.createdAt), desc(worldRecords.id)).limit(1);
  const stamp = hash([1, style?.versionId, shot.revision, scene.revision, story.revision, previous?.id, previous?.revision, latestCharacter?.id, latestLocation?.id, advanced]);
  const existing = await tx.select({ id: storyAcknowledgments.warningId }).from(storyAcknowledgments)
    .where(and(eq(storyAcknowledgments.ownerId, ownerId), eq(storyAcknowledgments.shotId, shotId)));
  const acknowledged = new Set(existing.map(({ id }) => id));
  const warnings: Warning[] = [];
  function warn(code: WarningCode, before?: string, after?: string) {
    const id = hash([shotId, stamp, code, before, after]);
    warnings.push({ id, code, before, after, acknowledged: acknowledged.has(id) });
  }
  if (!location) warn("missingLocation");
  if (!character) warn("missingCharacter");
  if (latestLocation && latestLocation.id !== location?.id) warn("staleLocation");
  if (latestCharacter && latestCharacter.id !== character?.id) warn("staleCharacter");
  if (previous) {
    if (scene.locationVersionId && previous.locationVersionId && scene.locationVersionId !== previous.locationVersionId && !scene.transition) warn("locationChanged");
    for (const field of sceneStateFields) {
      const before = previous.after[field]?.trim();
      const after = scene.before[field]?.trim();
      if (before && after && before.toLowerCase() !== after.toLowerCase()) warn(field, before, after);
    }
  }
  const prompt = [
    shot.action, shot.camera, scene.summary, story.style, style?.title, style?.description, ...Object.values(style?.details ?? {}), location?.description, character?.identity,
    character?.appearance, ...Object.values(scene.before), scene.transition,
  ].filter(Boolean).join("\n\n");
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
