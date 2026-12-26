import "server-only";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { characterRelationships, characters, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/http";
import type { Transaction } from "@/modules/plans/entitlements";
import { editUniverseContent, getUniverse, universeAccessCondition } from "@/modules/universe/service";
import {
  ensureRelationshipMapBaseline,
  recordRelationshipMapSnapshot,
} from "@/modules/history/graph-asset-history";
import { recordCharacterSnapshot } from "./character-history";
import { characterPersonaSchema, normalizeCharacterPersona, type PersonaUpdateInput } from "./persona";
import type {
  GraphLayoutInput,
  RelationshipInput,
  RelationshipItem,
  RelationshipUpdate,
} from "./relationship-contracts";

const invalidRef = () => new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
const missing = () => new ApiError(404, "NOT_FOUND", "errors.notFound");
const conflict = () => new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");

function toRelationshipItem(row: typeof characterRelationships.$inferSelect): RelationshipItem {
  return {
    id: row.id,
    universeId: row.universeId,
    sourceCharacterId: row.sourceCharacterId,
    targetCharacterId: row.targetCharacterId,
    label: row.label,
    reverseLabel: row.reverseLabel,
    category: row.category,
    direction: row.direction,
    status: row.status,
    strength: row.strength,
    description: row.description,
    storyLinks: Array.isArray(row.storyLinks) ? row.storyLinks : [],
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function assertUniverseCharacters(tx: Transaction, universeId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  const rows = await tx.select({ id: characters.id }).from(characters)
    .where(and(eq(characters.universeId, universeId), inArray(characters.id, unique)));
  if (rows.length !== unique.length) throw invalidRef();
}

async function assertUniverseStories(tx: Transaction, universeId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  const rows = await tx.select({ id: stories.id }).from(stories)
    .where(and(eq(stories.universeId, universeId), isNull(stories.deletedAt), inArray(stories.id, unique)));
  if (rows.length !== unique.length) throw invalidRef();
}

export async function listCharacterRelationships(actorId: string, universeId: string): Promise<RelationshipItem[]> {
  await getUniverse(actorId, universeId);
  const rows = await getDatabase().select().from(characterRelationships)
    .where(eq(characterRelationships.universeId, universeId))
    .orderBy(asc(characterRelationships.createdAt), asc(characterRelationships.id));
  return rows.map(toRelationshipItem);
}

export async function createCharacterRelationship(
  actorId: string,
  universeId: string,
  input: RelationshipInput,
): Promise<RelationshipItem> {
  if (input.sourceCharacterId === input.targetCharacterId) throw invalidRef();
  return editUniverseContent(actorId, universeId, async (tx) => {
    await assertUniverseCharacters(tx, universeId, [input.sourceCharacterId, input.targetCharacterId]);
    await assertUniverseStories(tx, universeId, input.storyLinks.map((link) => link.storyId));
    await ensureRelationshipMapBaseline(tx, universeId, actorId);
    const [created] = await tx.insert(characterRelationships).values({
      universeId,
      sourceCharacterId: input.sourceCharacterId,
      targetCharacterId: input.targetCharacterId,
      label: input.label,
      reverseLabel: input.reverseLabel,
      category: input.category,
      direction: input.direction,
      status: input.status,
      strength: input.strength,
      description: input.description,
      storyLinks: input.storyLinks,
    }).returning();
    await recordRelationshipMapSnapshot(tx, {
      universeId,
      actorUserId: actorId,
      changeType: "relationship_created",
      summary: created.label,
    });
    return toRelationshipItem(created);
  });
}

export async function updateCharacterRelationship(
  actorId: string,
  universeId: string,
  relationshipId: string,
  input: RelationshipUpdate,
): Promise<RelationshipItem> {
  return editUniverseContent(actorId, universeId, async (tx) => {
    const [existing] = await tx.select().from(characterRelationships)
      .where(and(eq(characterRelationships.id, relationshipId), eq(characterRelationships.universeId, universeId)))
      .for("update");
    if (!existing) throw missing();
    if (existing.revision !== input.revision) throw conflict();

    const nextSource = input.sourceCharacterId ?? existing.sourceCharacterId;
    const nextTarget = input.targetCharacterId ?? existing.targetCharacterId;
    if (nextSource === nextTarget) throw invalidRef();

    if (input.sourceCharacterId !== undefined || input.targetCharacterId !== undefined) {
      await assertUniverseCharacters(tx, universeId, [nextSource, nextTarget]);
    }
    if (input.storyLinks !== undefined) {
      await assertUniverseStories(tx, universeId, input.storyLinks.map((link) => link.storyId));
    }

    await ensureRelationshipMapBaseline(tx, universeId, actorId);
    const [updated] = await tx.update(characterRelationships).set({
      sourceCharacterId: nextSource,
      targetCharacterId: nextTarget,
      label: input.label ?? existing.label,
      reverseLabel: input.reverseLabel ?? existing.reverseLabel,
      category: input.category ?? existing.category,
      direction: input.direction ?? existing.direction,
      status: input.status ?? existing.status,
      strength: input.strength ?? existing.strength,
      description: input.description ?? existing.description,
      storyLinks: input.storyLinks ?? existing.storyLinks,
      revision: existing.revision + 1,
      updatedAt: new Date(),
    }).where(eq(characterRelationships.id, relationshipId)).returning();
    await recordRelationshipMapSnapshot(tx, {
      universeId,
      actorUserId: actorId,
      changeType: "relationship_edited",
      summary: updated.label,
    });
    return toRelationshipItem(updated);
  });
}

export async function deleteCharacterRelationship(
  actorId: string,
  universeId: string,
  relationshipId: string,
) {
  return editUniverseContent(actorId, universeId, async (tx) => {
    const [existing] = await tx.select({ id: characterRelationships.id, label: characterRelationships.label })
      .from(characterRelationships)
      .where(and(eq(characterRelationships.id, relationshipId), eq(characterRelationships.universeId, universeId)))
      .limit(1);
    if (!existing) throw missing();
    await ensureRelationshipMapBaseline(tx, universeId, actorId);
    const [deleted] = await tx.delete(characterRelationships)
      .where(and(eq(characterRelationships.id, relationshipId), eq(characterRelationships.universeId, universeId)))
      .returning({ id: characterRelationships.id });
    if (!deleted) throw missing();
    await recordRelationshipMapSnapshot(tx, {
      universeId,
      actorUserId: actorId,
      changeType: "relationship_deleted",
      summary: existing.label,
    });
    return { id: deleted.id, deleted: true as const };
  });
}

export async function saveRelationshipGraphLayout(
  actorId: string,
  universeId: string,
  input: GraphLayoutInput,
) {
  return editUniverseContent(actorId, universeId, async (tx) => {
    const deduped = Array.from(new Map(input.positions.map((pos) => [pos.characterId, pos])).values());
    await assertUniverseCharacters(tx, universeId, deduped.map((pos) => pos.characterId));
    await ensureRelationshipMapBaseline(tx, universeId, actorId);
    for (const pos of deduped) {
      await tx.update(characters)
        .set({ graphX: pos.x, graphY: pos.y })
        .where(and(eq(characters.id, pos.characterId), eq(characters.universeId, universeId)));
    }
    await recordRelationshipMapSnapshot(tx, {
      universeId,
      actorUserId: actorId,
      changeType: "layout_saved",
      coalesceWindowMs: 12_000,
    });
    return { updated: deduped.length };
  });
}

export async function updateCharacterPersona(
  actorId: string,
  characterId: string,
  input: PersonaUpdateInput,
) {
  const [parent] = await getDatabase()
    .select({ id: characters.id, universeId: characters.universeId })
    .from(characters)
    .innerJoin(universes, eq(characters.universeId, universes.id))
    .where(and(eq(characters.id, characterId), universeAccessCondition(actorId), isNull(universes.deletedAt)))
    .limit(1);
  if (!parent) throw missing();

  return editUniverseContent(actorId, parent.universeId, async (tx) => {
    const [existing] = await tx.select({ id: characters.id, personaRevision: characters.personaRevision })
      .from(characters)
      .where(and(eq(characters.id, characterId), eq(characters.universeId, parent.universeId)))
      .for("update");
    if (!existing) throw missing();
    if (existing.personaRevision !== input.revision) throw conflict();

    const normalized = normalizeCharacterPersona(characterPersonaSchema.parse(input.persona));
    await assertUniverseStories(tx, parent.universeId, normalized.arcs.map((arc) => arc.storyId));

    const [updated] = await tx.update(characters)
      .set({
        persona: normalized,
        personaRevision: existing.personaRevision + 1,
      })
      .where(eq(characters.id, characterId))
      .returning({
        id: characters.id,
        persona: characters.persona,
        personaRevision: characters.personaRevision,
      });

    await recordCharacterSnapshot(tx, {
      characterId: updated.id,
      actorUserId: actorId,
      changeType: "persona_edited",
    });

    return {
      id: updated.id,
      persona: normalizeCharacterPersona(updated.persona),
      personaRevision: updated.personaRevision,
    };
  });
}
