import { and, desc, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { normalizeCreativeConfig } from "@/modules/universe/creative-config";
import type { Database, Transaction } from "@/db/connect";
import {
  characterReferenceSlots,
  characterRelationships,
  characters,
  characterVersions,
  dialogueLines,
  locationConnections,
  locations,
  locationVersions,
  scenes,
  shots,
  stories,
  storedImages,
  universes,
  worldRecords,
  worldRecordVersions,
  type ContextSourceRef,
  type SceneState,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { relayCompatible, MAX_RELAY_GENERATIONS } from "@/modules/story/video-guardrails";
import { relayDepth } from "@/modules/generation/relay-lineage";
import { castReferencesForShot, type CastReferenceItem } from "./reference-caster";

type DbLike = Database | Transaction;

export type RetrievedCharacter = {
  id: string;
  versionId: string;
  name: string;
  identity: string;
  appearance: string;
  profile: Record<string, unknown>;
  persona: Record<string, unknown>;
  imageId: string | null;
  slots: Array<{ slot: string; assetId: string; notes: string }>;
  relationships: string[];
};

export type RetrievedLocation = {
  id: string;
  versionId: string;
  name: string;
  description: string;
  details: Record<string, unknown>;
  placeProfile: Record<string, unknown>;
  imageId: string | null;
  connections: string[];
};

export type RetrievedWorldEntry = {
  id: string;
  kind: string;
  title: string;
  description: string;
  details: Record<string, unknown>;
  profile: Record<string, unknown>;
  referenceId?: string | null;
};

export type UniverseRagContext = {
  universeName: string;
  universeGenre: string;
  projectLanguage: string;
  visualStyleDirective?: string;
  style?: RetrievedWorldEntry;
  characters: RetrievedCharacter[];
  locations: RetrievedLocation[];
  props: RetrievedWorldEntry[];
  worldLore: RetrievedWorldEntry[];
  storySummary?: {
    title: string;
    synopsis: string;
    narrativeExcerpt?: string;
    style: string;
    language: string;
  };
  continuityAnchor?: string;
  previousTailFrameId?: string | null;
  previousBeats: string[];
  recommendedReferenceAssetIds: string[];
  recommendedReferences?: CastReferenceItem[];
  sources: ContextSourceRef[];
};

export type RetrieveContextInput = {
  universeId: string;
  userPrompt?: string;
  storyId?: string | null;
  sceneId?: string | null;
  shotId?: string | null;
  characterVersionId?: string | null;
  characterVersionIds?: string[];
  locationVersionId?: string | null;
  worldRecordId?: string | null;
  kind?: "image" | "video" | "llm" | "audio";
  videoInputMode?: "start_frame" | "start_end_frame" | "reference_ingredients" | "multi_angle_sequence" | "text_only";
  relayAssetId?: string | null;
  maxLoreEntries?: number;
  maxReferences?: number;
};

function tokenize(text: string): string[] {
  return [...new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, " ")
      .split(/\s+/)
      .filter((token) => token.length >= 2),
  )].slice(0, 48);
}

function lexicalScore(queryTokens: string[], haystack: string): number {
  if (!queryTokens.length || !haystack) return 0;
  const lower = haystack.toLowerCase();
  const words = new Set(lower.replace(/[^\p{L}\p{N}\s]+/gu, " ").split(/\s+/).filter(Boolean));
  let score = 0;
  for (const token of queryTokens) {
    if (token.length === 2) {
      if (words.has(token)) score += 2;
    } else if (lower.includes(token)) {
      score += token.length >= 6 ? 2 : 1;
    }
  }
  return score;
}

function formatStateSnippet(state: SceneState | undefined | null): string {
  if (!state) return "";
  return [
    state.outfit && `outfit: ${state.outfit}`,
    state.props && `props: ${state.props}`,
    state.time && `time: ${state.time}`,
    state.weather && `weather: ${state.weather}`,
    state.lighting && `lighting: ${state.lighting}`,
    state.condition && `condition: ${state.condition}`,
    state.mood && `mood: ${state.mood}`,
  ].filter(Boolean).join(", ");
}

export async function retrieveUniverseContext(
  db: DbLike,
  input: RetrieveContextInput,
): Promise<UniverseRagContext> {
  const [universe] = await db
    .select({
      id: universes.id,
      name: universes.name,
      genre: universes.genre,
      projectLanguage: universes.projectLanguage,
      creativeConfig: universes.creativeConfig,
    })
    .from(universes)
    .where(and(eq(universes.id, input.universeId), isNull(universes.deletedAt)));

  if (!universe) {
    return {
      universeName: "",
      universeGenre: "",
      projectLanguage: "en",
      characters: [],
      locations: [],
      props: [],
      worldLore: [],
      previousBeats: [],
      recommendedReferenceAssetIds: [],
      recommendedReferences: [],
      sources: [],
    };
  }

  const missing = () => new ApiError(404, "NOT_FOUND", "errors.notFound");
  let resolvedStoryId = input.storyId ?? null;
  let resolvedScene: typeof scenes.$inferSelect | null = null;
  let resolvedShot: typeof shots.$inferSelect | null = null;
  if (input.shotId) {
    const [row] = await db.select({ shot: shots, scene: scenes }).from(shots)
      .innerJoin(scenes, eq(scenes.id, shots.sceneId))
      .innerJoin(stories, eq(stories.id, scenes.storyId))
      .where(and(eq(shots.id, input.shotId), eq(stories.universeId, input.universeId),
        isNull(shots.deletedAt), isNull(scenes.deletedAt), isNull(stories.deletedAt)));
    if (!row || (input.sceneId && row.scene.id !== input.sceneId)
        || (resolvedStoryId && row.scene.storyId !== resolvedStoryId)) throw missing();
    resolvedShot = row.shot;
    resolvedScene = row.scene;
    resolvedStoryId = row.scene.storyId;
  } else if (input.sceneId) {
    const [row] = await db.select({ scene: scenes }).from(scenes)
      .innerJoin(stories, eq(stories.id, scenes.storyId))
      .where(and(eq(scenes.id, input.sceneId), eq(stories.universeId, input.universeId),
        isNull(scenes.deletedAt), isNull(stories.deletedAt)));
    if (!row || (resolvedStoryId && row.scene.storyId !== resolvedStoryId)) throw missing();
    resolvedScene = row.scene;
    resolvedStoryId = row.scene.storyId;
  }
  if (resolvedStoryId) {
    const [story] = await db.select({ id: stories.id }).from(stories).where(and(
      eq(stories.id, resolvedStoryId), eq(stories.universeId, input.universeId), isNull(stories.deletedAt)));
    if (!story) throw missing();
  }

  const effectiveCharIds = new Set<string>([
    ...(input.characterVersionId ? [input.characterVersionId] : []),
    ...(input.characterVersionIds ?? []),
    ...(resolvedShot?.characterVersionId ? [resolvedShot.characterVersionId] : []),
    ...(resolvedShot?.production?.castVersionIds ?? []),
  ]);
  const effectiveLocationVersionId = input.locationVersionId ?? resolvedScene?.locationVersionId ?? null;
  const queryText = [input.userPrompt, resolvedShot?.action, resolvedShot?.camera, resolvedScene?.summary]
    .filter(Boolean)
    .join(" ");
  const queryTokens = tokenize(queryText);
  const sources: ContextSourceRef[] = [];

  // World records & style
  const recordRows = await db
    .select({ record: worldRecords, version: worldRecordVersions })
    .from(worldRecords)
    .innerJoin(worldRecordVersions, eq(worldRecordVersions.recordId, worldRecords.id))
    .where(and(eq(worldRecords.universeId, input.universeId), isNull(worldRecords.archivedAt)))
    .orderBy(desc(worldRecordVersions.version));
  if (input.worldRecordId && !recordRows.some(({ record }) => record.id === input.worldRecordId)) throw missing();

  const latestByRecord = new Map<string, { record: typeof worldRecords.$inferSelect; version: typeof worldRecordVersions.$inferSelect }>();
  for (const row of recordRows) {
    if (!row.version.approvedAt && input.worldRecordId !== row.record.id) continue;
    const existing = latestByRecord.get(row.record.id);
    if (!existing || (row.record.activeVersion !== null && row.version.version === row.record.activeVersion)) {
      latestByRecord.set(row.record.id, row);
    }
  }

  const shotPropVersionIds = new Set(resolvedShot?.production?.props?.map((p) => p.versionId) ?? []);
  const selectedStyleRecordId = [...latestByRecord.values()]
    .filter(({ record, version }) => record.kind === "style" && version.approvedAt)
    .sort((a, b) => b.record.createdAt.getTime() - a.record.createdAt.getTime() || b.record.id.localeCompare(a.record.id))[0]?.record.id;
  let style: RetrievedWorldEntry | undefined;
  const props: RetrievedWorldEntry[] = [];
  const loreCandidates: Array<{ entry: RetrievedWorldEntry; score: number }> = [];

  for (const { record, version } of [...latestByRecord.values()].map((row) =>
    recordRows.find((candidate) => candidate.record.id === row.record.id && shotPropVersionIds.has(candidate.version.id) && candidate.version.approvedAt) ?? row)) {
    const entry: RetrievedWorldEntry = {
      id: record.id,
      kind: record.kind,
      title: version.title,
      description: version.description,
      details: version.details as Record<string, unknown>,
      profile: record.profile as Record<string, unknown>,
      referenceId: version.referenceId,
    };
    if (record.kind === "style") {
      if (version.approvedAt && (!style || record.id === selectedStyleRecordId)) style = entry;
      continue;
    }
    const isRequested = input.worldRecordId === record.id || shotPropVersionIds.has(version.id);
    const score =
      (isRequested ? 100 : 0) +
      lexicalScore(queryTokens, `${version.title} ${version.description} ${JSON.stringify(record.profile)}`);
    if (record.kind === "prop" && (resolvedShot ? isRequested : isRequested || score > 0)) {
      props.push(entry);
    } else if (isRequested || score > 0 || (queryTokens.length === 0 && input.kind === "llm")) {
      loreCandidates.push({ entry, score: isRequested ? 100 : score });
    }
  }

  if (style) {
    sources.push({ kind: "style", id: style.id, title: style.title, reason: "Active visual style" });
  }

  const maxLore = input.maxLoreEntries ?? 4;
  const worldLore = loreCandidates
    .sort((a, b) => b.score - a.score)
    .slice(0, maxLore)
    .map(({ entry }) => entry);

  for (const item of worldLore) {
    sources.push({
      kind: "world",
      id: item.id,
      title: item.title,
      reason: input.worldRecordId === item.id ? "Selected world record" : `Relevant ${item.kind}`,
    });
  }
  for (const prop of props.slice(0, 3)) {
    sources.push({ kind: "prop", id: prop.id, title: prop.title, reason: "Referenced prop" });
  }

  // Characters + activeVersionId preference + reference slots + relationships
  const charRows = await db
    .select({ character: characters, version: characterVersions })
    .from(characters)
    .innerJoin(characterVersions, eq(characterVersions.characterId, characters.id))
    .where(eq(characters.universeId, input.universeId))
    .orderBy(desc(characterVersions.approvedAt), desc(characterVersions.version));

  const charById = new Map<string, { character: typeof characters.$inferSelect; version: typeof characterVersions.$inferSelect }>();
  if ([...effectiveCharIds].some((id) => !charRows.some(({ version }) => version.id === id))) throw missing();
  for (const row of charRows) {
    if (!row.version.approvedAt && !effectiveCharIds.has(row.version.id)) continue;
    const picked = charById.get(row.character.id);
    const rowRequested = effectiveCharIds.has(row.version.id);
    const pickedRequested = picked ? effectiveCharIds.has(picked.version.id) : false;
    const rowActive = row.character.activeVersionId === row.version.id;
    const pickedActive = picked ? picked.character.activeVersionId === picked.version.id : false;
    if (!picked || (rowRequested && !pickedRequested) || (!pickedRequested && rowActive && !pickedActive)) {
      charById.set(row.character.id, row);
    }
  }

  for (const prop of props) {
    const version = recordRows.find((row) => row.record.id === prop.id && shotPropVersionIds.has(row.version.id));
    const state = resolvedShot?.production.props?.find((item) => item.versionId === version?.version.id);
    if (!state) continue;
    const holder = charRows.find((row) => row.character.id === state.ownerId)?.character.name;
    prop.description = [holder && `held by ${holder}`, state.condition && `condition: ${state.condition}`, prop.description].filter(Boolean).join(". ");
  }

  const allSlots = charRows.length
    ? await db
        .select()
        .from(characterReferenceSlots)
        .where(inArray(characterReferenceSlots.versionId, [...charById.values()].map((r) => r.version.id)))
    : [];
  const slotsByVersion = new Map<string, typeof allSlots>();
  for (const s of allSlots) {
    const arr = slotsByVersion.get(s.versionId) ?? [];
    arr.push(s);
    slotsByVersion.set(s.versionId, arr);
  }

  const needRelationships = input.kind === "llm" || effectiveCharIds.size > 1;
  const relRows = needRelationships
    ? await db
        .select()
        .from(characterRelationships)
        .where(eq(characterRelationships.universeId, input.universeId))
    : [];
  const charNameById = new Map<string, string>();
  for (const { character } of charById.values()) charNameById.set(character.id, character.name);

  const selectedCharacters: RetrievedCharacter[] = [];
  for (const { character, version } of charById.values()) {
    const explicit = effectiveCharIds.has(version.id);
    const mentioned = queryTokens.length > 0 && lexicalScore(queryTokens, character.name) > 0;
    if (resolvedShot && !explicit) continue;
    if (!explicit && !mentioned && (effectiveCharIds.size > 0 || queryTokens.length > 0)) continue;
    const rels = relRows
      .filter((r) => r.sourceCharacterId === character.id || r.targetCharacterId === character.id)
      .slice(0, 6)
      .map((r) => {
        const otherId = r.sourceCharacterId === character.id ? r.targetCharacterId : r.sourceCharacterId;
        const otherName = charNameById.get(otherId) ?? "Unknown";
        const label = r.sourceCharacterId === character.id ? r.label : r.reverseLabel || r.label;
        return `${character.name} -> ${otherName}: ${label} (${r.category})`;
      });
    const slots = (slotsByVersion.get(version.id) ?? []).map((s) => ({
      slot: s.slot,
      assetId: s.assetId,
      notes: s.notes,
    }));
    const storyState = resolvedStoryId
      ? version.profile?.states?.find((st) => st.storyId === resolvedStoryId)
      : undefined;
    const activeScenePos = resolvedScene?.position ?? null;
    const activeStateVariant = (version.profile?.stateVariants ?? []).find((variant) => {
      if (variant.storyId && resolvedStoryId && variant.storyId !== resolvedStoryId) return false;
      if (variant.storyId && !resolvedStoryId) return false;
      if (activeScenePos !== null) {
        if (typeof variant.fromScenePosition === "number" && activeScenePos < variant.fromScenePosition) return false;
        if (typeof variant.toScenePosition === "number" && activeScenePos > variant.toScenePosition) return false;
      }
      return true;
    });
    const enrichedProfile: Record<string, unknown> = {
      ...(version.profile as Record<string, unknown>),
      ...(storyState?.outfit ? { outfit: storyState.outfit } : {}),
      ...(storyState?.emotion ? { activeEmotion: storyState.emotion } : {}),
      ...(storyState?.condition ? { activeCondition: storyState.condition } : {}),
      ...(activeStateVariant
        ? {
            _activeVariantId: activeStateVariant.id,
            _activeVariantName: activeStateVariant.name,
            _activeVariantMasterSheetId: activeStateVariant.masterSheetAssetId ?? undefined,
            _excludedAccessories: activeStateVariant.excludedAccessories,
            _includedAccessories: activeStateVariant.includedAccessories,
            _negativeLockText: activeStateVariant.negativeLockText ?? undefined,
          }
        : {}),
    };
    selectedCharacters.push({
      id: character.id,
      versionId: version.id,
      name: character.name,
      identity: version.identity,
      appearance: version.appearance,
      profile: enrichedProfile,
      persona: character.persona as Record<string, unknown>,
      imageId: version.imageId,
      slots,
      relationships: rels,
    });
    sources.push({
      kind: "character",
      id: character.id,
      title: character.name,
      reason: explicit ? `Selected (${slots.length} angle refs)` : "Mentioned in prompt",
    });
  }

  // Locations + connections
  const locRows = await db
    .select({ location: locations, version: locationVersions })
    .from(locations)
    .innerJoin(locationVersions, eq(locationVersions.locationId, locations.id))
    .where(eq(locations.universeId, input.universeId))
    .orderBy(desc(locationVersions.approvedAt), desc(locationVersions.version));

  const locById = new Map<string, { location: typeof locations.$inferSelect; version: typeof locationVersions.$inferSelect }>();
  const locByVersionId = new Map<string, { location: typeof locations.$inferSelect; version: typeof locationVersions.$inferSelect }>();
  if (effectiveLocationVersionId && !locRows.some(({ version }) => version.id === effectiveLocationVersionId)) throw missing();
  for (const row of locRows) {
    if (!row.version.approvedAt && row.version.id !== effectiveLocationVersionId) continue;
    locByVersionId.set(row.version.id, row);
    const picked = locById.get(row.location.id);
    if (!picked || effectiveLocationVersionId === row.version.id) {
      if (!picked || picked.version.id !== effectiveLocationVersionId) {
        locById.set(row.location.id, row);
      }
    }
  }
  const connRows = await db
    .select()
    .from(locationConnections)
    .where(eq(locationConnections.universeId, input.universeId));
  const locNameById = new Map<string, string>();
  for (const { location } of locById.values()) locNameById.set(location.id, location.name);

  const selectedLocations: RetrievedLocation[] = [];
  for (const { location, version } of locById.values()) {
    const explicit = effectiveLocationVersionId === version.id;
    const mentioned = queryTokens.length > 0 && lexicalScore(queryTokens, location.name) > 0;
    if (resolvedShot ? !explicit : !explicit && !mentioned) continue;
    const conns = connRows
      .filter((c) => c.sourceLocationId === location.id || c.targetLocationId === location.id)
      .slice(0, 5)
      .map((c) => {
        const otherId = c.sourceLocationId === location.id ? c.targetLocationId : c.sourceLocationId;
        const travel = c.travelTime ? ` (${c.travelTime})` : "";
        return `${location.name} -> ${locNameById.get(otherId) ?? "Unknown"}: ${c.label}${travel}`;
      });
    selectedLocations.push({
      id: location.id,
      versionId: version.id,
      name: location.name,
      description: version.description,
      details: version.details as Record<string, unknown>,
      placeProfile: location.placeProfile as Record<string, unknown>,
      imageId: version.imageId,
      connections: conns,
    });
    sources.push({
      kind: "location",
      id: location.id,
      title: location.name,
      reason: explicit ? "Selected location" : "Mentioned in prompt",
    });
  }

  // Chronological, position-aware story/scene/shot causal chain (ZERO future leakage!)
  let storySummary: UniverseRagContext["storySummary"];
  const previousBeats: string[] = [];
  let continuityAnchor = "";
  let previousTailFrameId: string | null = null;
  let previousTailFrameLabel: string | undefined;

  if (resolvedStoryId) {
    const [story] = await db
      .select()
      .from(stories)
      .where(and(eq(stories.id, resolvedStoryId), eq(stories.universeId, input.universeId), isNull(stories.deletedAt)));
    if (story) {
      storySummary = {
        title: story.title,
        synopsis: story.synopsis.slice(0, input.kind === "llm" ? 500 : 220),
        narrativeExcerpt: input.kind === "llm" && story.narrative ? story.narrative.slice(0, 500) : undefined,
        style: story.style,
        language: story.language,
      };
      sources.push({ kind: "story", id: story.id, title: story.title, reason: "Active story" });

      const priorSceneCutoff = resolvedScene ? resolvedScene.position : Number.MAX_SAFE_INTEGER;
      const priorScenes = await db
        .select()
        .from(scenes)
        .where(and(
          eq(scenes.storyId, story.id),
          isNull(scenes.deletedAt),
          resolvedScene ? lt(scenes.position, priorSceneCutoff) : undefined,
        ))
        .orderBy(desc(scenes.position))
        .limit(3);

      const orderedPriorScenes = [...priorScenes].reverse();
      for (const sc of orderedPriorScenes) {
        const locName = sc.locationVersionId ? locByVersionId.get(sc.locationVersionId)?.location.name : undefined;
        const afterText = formatStateSnippet(sc.after);
        previousBeats.push(
          `Scene ${sc.position} (${sc.title}${locName ? ` @ ${locName}` : ""}): ${sc.summary}${afterText ? ` [End state: ${afterText}]` : ""}`.slice(0, 280),
        );
      }

      const immediatePrevScene = orderedPriorScenes[orderedPriorScenes.length - 1] ?? null;

      // Prior shots in the CURRENT scene (strictly position < resolvedShot.position)
      let immediatePriorShot: typeof shots.$inferSelect | null = null;
      if (resolvedScene) {
        const priorShotsInScene = await db
          .select()
          .from(shots)
          .where(and(
            eq(shots.sceneId, resolvedScene.id),
            isNull(shots.deletedAt),
            resolvedShot ? lt(shots.position, resolvedShot.position) : undefined,
          ))
          .orderBy(desc(shots.position))
          .limit(2);

        for (const sh of [...priorShotsInScene].reverse()) {
          previousBeats.push(`Shot ${sh.position} (${sh.title}): ${sh.action}`.slice(0, 240));
        }
        immediatePriorShot = priorShotsInScene[0] ?? null;
      }

      // If this is the first shot of Scene N (or generating Scene N+1), grab closing shot of Scene N-1!
      let prevSceneClosingShot: typeof shots.$inferSelect | null = null;
      if (!immediatePriorShot && immediatePrevScene) {
        const [lastShot] = await db
          .select()
          .from(shots)
          .where(and(eq(shots.sceneId, immediatePrevScene.id), isNull(shots.deletedAt), isNotNull(shots.title)))
          .orderBy(desc(shots.position))
          .limit(1);
        prevSceneClosingShot = lastShot ?? null;
        if (prevSceneClosingShot) {
          previousBeats.push(
            `Closing Shot of Scene ${immediatePrevScene.position} (${prevSceneClosingShot.title}): ${prevSceneClosingShot.action}`.slice(0, 260),
          );
        }
      }

      const anchorShot = immediatePriorShot ?? prevSceneClosingShot;
      if (anchorShot) {
        const anchorScene = immediatePriorShot ? resolvedScene : immediatePrevScene;
        previousTailFrameId = resolvedShot && resolvedScene && anchorScene
          && relayCompatible(anchorShot, resolvedShot, anchorScene, resolvedScene)
          ? (anchorShot.production.videoId ? anchorShot.tailFrameAssetId : anchorShot.production.pictureId ?? null) : null;
        if (input.relayAssetId === undefined && previousTailFrameId && await relayDepth(db, input.universeId, previousTailFrameId) >= MAX_RELAY_GENERATIONS) {
          previousTailFrameId = null;
        }
        previousTailFrameLabel = immediatePriorShot
          ? `Shot ${anchorShot.position} Last Frame`
          : `Scene ${immediatePrevScene?.position ?? "?"} Closing Frame`;

        const [lastDialogue] = input.kind === "video" || input.kind === "image" ? [] : await db
          .select({ speaker: dialogueLines.speaker, text: dialogueLines.text })
          .from(dialogueLines)
          .where(eq(dialogueLines.shotId, anchorShot.id))
          .orderBy(desc(dialogueLines.endMs))
          .limit(1);

        const prevLoc = immediatePrevScene?.locationVersionId
          ? locByVersionId.get(immediatePrevScene.locationVersionId)
          : null;
        const currLoc = resolvedScene?.locationVersionId
          ? locByVersionId.get(resolvedScene.locationVersionId)
          : null;
        const spatialBridge = prevLoc && currLoc && prevLoc.location.id !== currLoc.location.id
          ? connRows.find((c) =>
              (c.sourceLocationId === prevLoc.location.id && c.targetLocationId === currLoc.location.id)
              || (c.direction === "mutual" && c.sourceLocationId === currLoc.location.id && c.targetLocationId === prevLoc.location.id),
            )
          : null;

        const prevEndState = formatStateSnippet(immediatePrevScene?.after);
        const arrivalNote = resolvedScene?.continuitySnapshot?.bridgeArrivalNote?.trim();
        const weave = resolvedShot?.continuityMeta?.continuityWeave?.trim();

        continuityAnchor = [
          weave || arrivalNote || "",
          immediatePriorShot
            ? `Prior shot context (already completed): Shot ${immediatePriorShot.position} ("${immediatePriorShot.action}")`
            : immediatePrevScene
              ? `Following Scene ${immediatePrevScene.position} (${immediatePrevScene.title}${prevLoc ? ` at ${prevLoc.location.name}` : ""}): closing action "${anchorShot.action}"`
              : "",
          spatialBridge ? `Spatial route: ${spatialBridge.label}${spatialBridge.description ? ` — ${spatialBridge.description}` : ""}` : "",
          prevEndState ? `Carry-forward state: ${prevEndState}` : "",
          lastDialogue && input.kind !== "video" && input.kind !== "image" ? `Preceding line (${lastDialogue.speaker}): "${lastDialogue.text.slice(0, 100)}"` : "",
        ].filter(Boolean).join(". ");
      }
    }
  }

  if (input.relayAssetId !== undefined) previousTailFrameId = input.relayAssetId;
  const requestedOrder = [...effectiveCharIds];
  selectedCharacters.sort((a, b) => {
    const rank = (id: string) => requestedOrder.includes(id) ? requestedOrder.indexOf(id) : requestedOrder.length;
    return rank(a.versionId) - rank(b.versionId) || a.versionId.localeCompare(b.versionId);
  });
  selectedLocations.sort((a, b) => Number(b.versionId === effectiveLocationVersionId) - Number(a.versionId === effectiveLocationVersionId)
    || a.versionId.localeCompare(b.versionId));
  const referenceIds = [...new Set([
    previousTailFrameId, resolvedShot?.production.pictureId,
    ...selectedCharacters.flatMap((ch) => {
      const variantMaster = typeof ch.profile._activeVariantMasterSheetId === "string"
        ? ch.profile._activeVariantMasterSheetId
        : null;
      const slices = Array.isArray(ch.profile.accessorySlices)
        ? (ch.profile.accessorySlices as Array<{ assetId?: string }>).map((s) => s.assetId ?? null)
        : [];
      return [ch.imageId, variantMaster, ...ch.slots.map((slot) => slot.assetId), ...slices];
    }),
    ...selectedLocations.map((loc) => loc.imageId), ...props.map((prop) => prop.referenceId),
  ].filter((id): id is string => Boolean(id)))];
  const valid = referenceIds.length ? await db.select({ id: storedImages.id }).from(storedImages).where(and(
    inArray(storedImages.id, referenceIds), eq(storedImages.universeId, input.universeId),
    eq(storedImages.assetType, "image"), isNotNull(storedImages.readyAt),
    isNotNull(storedImages.approvedAt), isNull(storedImages.archivedAt))) : [];
  const approved = new Set(valid.map(({ id }) => id));
  for (const ch of selectedCharacters) {
    ch.slots = ch.slots.filter((slot) => approved.has(slot.assetId));
    if (ch.imageId && !approved.has(ch.imageId)) ch.imageId = null;
    if (typeof ch.profile._activeVariantMasterSheetId === "string" && !approved.has(ch.profile._activeVariantMasterSheetId)) {
      delete ch.profile._activeVariantMasterSheetId;
    }
    if (Array.isArray(ch.profile.accessorySlices)) {
      ch.profile.accessorySlices = (ch.profile.accessorySlices as Array<{ assetId?: string }>)
        .filter((s) => Boolean(s.assetId && approved.has(s.assetId)));
    }
  }
  for (const loc of selectedLocations) if (loc.imageId && !approved.has(loc.imageId)) loc.imageId = null;
  for (const prop of props) if (prop.referenceId && !approved.has(prop.referenceId)) prop.referenceId = null;
  if (previousTailFrameId && !approved.has(previousTailFrameId)) previousTailFrameId = null;
  const normalizedConfig = normalizeCreativeConfig(universe.creativeConfig);
  const currentPicture = input.kind === "video" && resolvedShot?.production.pictureId
    && approved.has(resolvedShot.production.pictureId)
    && await relayDepth(db, input.universeId, resolvedShot.production.pictureId) < MAX_RELAY_GENERATIONS
    ? resolvedShot.production.pictureId : null;
  const allowMultiVideoIngredients =
    input.kind === "video"
    && (input.videoInputMode === "reference_ingredients" || input.videoInputMode === "multi_angle_sequence")
    && (input.maxReferences ?? 1) > 1;
  let castResult: { references: CastReferenceItem[]; assetIds: string[] };
  if (currentPicture && !allowMultiVideoIngredients) {
    castResult = {
      references: [{ assetId: currentPicture, role: "keyframe" as const, label: resolvedShot?.title ?? "Shot keyframe", reason: "Approved current shot composition" }],
      assetIds: [currentPicture],
    };
  } else {
    const baseCast = castReferencesForShot({
      directionText: queryText,
      explicitCameraAngle: resolvedShot?.production.cameraAngle ?? resolvedScene?.cameraAngle ?? null,
      maxReferences: Math.max(1, (input.maxReferences ?? 6) - (currentPicture ? 1 : 0)),
      previousTailFrameId: currentPicture ? null : previousTailFrameId,
      previousTailFrameLabel,
      relayOnly: Boolean(resolvedShot) && !allowMultiVideoIngredients,
      sceneComposition: Boolean(resolvedShot || resolvedScene),
      characters: selectedCharacters.slice(0, Math.max(4, effectiveCharIds.size)),
      locations: selectedLocations.slice(0, 2),
      props: props.slice(0, 3),
    });
    if (currentPicture) {
      const seen = new Set([currentPicture]);
      const extraRefs = baseCast.references.filter((ref) => !seen.has(ref.assetId));
      const combined = [
        { assetId: currentPicture, role: "keyframe" as const, label: resolvedShot?.title ?? "Shot keyframe", reason: "Approved start-frame / primary shot composition" },
        ...extraRefs,
      ].slice(0, input.maxReferences ?? 6);
      castResult = { references: combined, assetIds: combined.map((r) => r.assetId) };
    } else {
      castResult = baseCast;
    }
  }

  return {
    universeName: universe.name,
    universeGenre: universe.genre,
    projectLanguage: storySummary?.language ?? universe.projectLanguage,
    visualStyleDirective: normalizedConfig.visualStyleDirective || undefined,
    style,
    characters: selectedCharacters.slice(0, Math.max(4, effectiveCharIds.size)),
    locations: selectedLocations.slice(0, 2),
    props: props.slice(0, 3),
    worldLore,
    storySummary,
    continuityAnchor: continuityAnchor || undefined,
    previousTailFrameId,
    previousBeats,
    recommendedReferenceAssetIds: castResult.assetIds,
    recommendedReferences: castResult.references,
    sources,
  };
}
