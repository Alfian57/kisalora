import "server-only";
import { listCharacterRelationships } from "@/modules/story/relationships";
import { listReferences } from "@/modules/story/references";
import { listStories } from "@/modules/story/service";
import { productionUsage } from "@/modules/story/usage";
import { listLocationConnections } from "@/modules/world/places";
import { listWorldRecords } from "@/modules/world/service";
import { getDatabase } from "@/db/client";
import { stories, storyTimelines } from "@/db/schema";
import { and, eq, isNull } from "drizzle-orm";

export type ConnectedEntityLink = {
  id: string;
  entityType: "character" | "place" | "world" | "story" | "scene";
  title: string;
  subtitle: string;
  summary: string;
  imageId: string | null;
  href: string;
  relationLabel?: string;
  direction?: "outgoing" | "incoming" | "mutual";
  notes?: string;
};

export type EntityConnectionsBundle = {
  characters: ConnectedEntityLink[];
  places: ConnectedEntityLink[];
  worldRecords: ConnectedEntityLink[];
  stories: ConnectedEntityLink[];
};

export type EntityConnections = EntityConnectionsBundle;

export type UniverseConnectionsIndex = {
  byCharacter: Record<string, EntityConnectionsBundle>;
  byPlace: Record<string, EntityConnectionsBundle>;
  byWorldRecord: Record<string, EntityConnectionsBundle>;
  byStory: Record<string, {
    characters: ConnectedEntityLink[];
    places: ConnectedEntityLink[];
    worldRecords: ConnectedEntityLink[];
    timelineClipCount: number;
    timelineDurationMs: number;
  }>;
  byScene: Record<string, {
    location: ConnectedEntityLink | null;
    cast: ConnectedEntityLink[];
    props: ConnectedEntityLink[];
    worldRecords: ConnectedEntityLink[];
  }>;
};

function pushUnique(list: ConnectedEntityLink[], item: ConnectedEntityLink) {
  const key = `${item.entityType}:${item.id}:${item.relationLabel ?? ""}`;
  if (list.some((existing) => `${existing.entityType}:${existing.id}:${existing.relationLabel ?? ""}` === key)) {
    return;
  }
  list.push(item);
}

function emptyBundle(): EntityConnectionsBundle {
  return { characters: [], places: [], worldRecords: [], stories: [] };
}

export async function getUniverseConnections(
  actorId: string,
  universeId: string,
  path: string,
): Promise<UniverseConnectionsIndex> {
  const db = getDatabase();
  const [refs, world, relationships, connections, storyList, usage, timelineRows] = await Promise.all([
    listReferences(actorId, universeId),
    listWorldRecords(actorId, universeId),
    listCharacterRelationships(actorId, universeId),
    listLocationConnections(actorId, universeId),
    listStories(actorId, universeId),
    productionUsage(actorId, universeId),
    db
      .select({
        storyId: storyTimelines.storyId,
        composition: storyTimelines.composition,
      })
      .from(storyTimelines)
      .innerJoin(stories, eq(stories.id, storyTimelines.storyId))
      .where(and(eq(stories.universeId, universeId), isNull(stories.deletedAt))),
  ]);

  // Deduplicate latest character/location versions by entity ID + keep version-to-entity maps
  const charById = new Map<string, (typeof refs.characters)[number]>();
  const charByVersionId = new Map<string, (typeof refs.characters)[number]>();
  for (const ch of refs.characters) {
    charByVersionId.set(ch.versionId, ch);
    if (!charById.has(ch.id)) charById.set(ch.id, ch);
  }

  const placeById = new Map<string, (typeof refs.locations)[number]>();
  const placeByVersionId = new Map<string, (typeof refs.locations)[number]>();
  for (const loc of refs.locations) {
    placeByVersionId.set(loc.versionId, loc);
    if (!placeById.has(loc.id)) placeById.set(loc.id, loc);
  }

  const worldById = new Map<string, (typeof world)[number]>();
  const worldByVersionId = new Map<string, (typeof world)[number]>();
  for (const rec of world) {
    if (rec.archivedAt) continue;
    worldById.set(rec.id, rec);
    for (const v of rec.versions) {
      worldByVersionId.set(v.id, rec);
    }
  }

  const storyById = new Map(storyList.map((st) => [st.id, st]));
  const timelineByStory = new Map(
    timelineRows.map((row) => {
      const clips = Array.isArray(row.composition?.clips) ? row.composition.clips : [];
      const durationMs = clips.reduce((end, clip) => Math.max(end, clip.startMs + clip.durationMs), 0);
      return [row.storyId, { clipCount: clips.length, durationMs }];
    }),
  );

  const charLink = (id: string, extra?: Partial<ConnectedEntityLink>): ConnectedEntityLink | null => {
    const ch = charById.get(id);
    if (!ch) return null;
    return {
      id: ch.id,
      entityType: "character",
      title: ch.name,
      subtitle: ch.profile.role || ch.identity.slice(0, 60),
      summary: [ch.identity, ch.appearance, ch.persona.summary].filter(Boolean).join(" · ").slice(0, 260),
      imageId: ch.imageId ?? ch.slots[0]?.assetId ?? null,
      href: `${path}/characters?character=${ch.id}`,
      ...extra,
    };
  };

  const placeLink = (id: string, extra?: Partial<ConnectedEntityLink>): ConnectedEntityLink | null => {
    const loc = placeById.get(id);
    if (!loc) return null;
    return {
      id: loc.id,
      entityType: "place",
      title: loc.name,
      subtitle: loc.placeProfile.placeType || loc.details.region || "",
      summary: [loc.placeProfile.summary || loc.description, loc.placeProfile.atmosphere].filter(Boolean).join(" · ").slice(0, 260),
      imageId: loc.imageId ?? null,
      href: `${path}/places?place=${loc.id}`,
      ...extra,
    };
  };

  const worldLink = (id: string, extra?: Partial<ConnectedEntityLink>): ConnectedEntityLink | null => {
    const rec = worldById.get(id);
    if (!rec) return null;
    const latest = rec.versions[0];
    return {
      id: rec.id,
      entityType: "world",
      title: latest?.title ?? rec.kind,
      subtitle: rec.kind,
      summary: [rec.profile.overview || latest?.description || "", rec.profile.continuityNotes].filter(Boolean).join(" · ").slice(0, 260),
      imageId: latest?.referenceId ?? null,
      href: `${path}/world?record=${rec.id}`,
      ...extra,
    };
  };

  const storyLink = (id: string, extra?: Partial<ConnectedEntityLink>): ConnectedEntityLink | null => {
    const st = storyById.get(id);
    if (!st) return null;
    const prefix = st.season && st.episode ? `S${st.season} E${st.episode}` : "";
    return {
      id: st.id,
      entityType: "story",
      title: st.title,
      subtitle: [prefix, st.language.toUpperCase()].filter(Boolean).join(" · "),
      summary: st.synopsis || "",
      imageId: null,
      href: `${path}/stories/${st.id}`,
      ...extra,
    };
  };

  const byCharacter: Record<string, EntityConnectionsBundle> = {};
  const byPlace: Record<string, EntityConnectionsBundle> = {};
  const byWorldRecord: Record<string, EntityConnectionsBundle> = {};
  const byStory: UniverseConnectionsIndex["byStory"] = {};
  const byScene: UniverseConnectionsIndex["byScene"] = {};

  const ensureChar = (id: string) => (byCharacter[id] ??= emptyBundle());
  const ensurePlace = (id: string) => (byPlace[id] ??= emptyBundle());
  const ensureWorld = (id: string) => (byWorldRecord[id] ??= emptyBundle());
  const ensureStory = (id: string) => {
    if (!byStory[id]) {
      const tl = timelineByStory.get(id);
      byStory[id] = {
        characters: [],
        places: [],
        worldRecords: [],
        timelineClipCount: tl?.clipCount ?? 0,
        timelineDurationMs: tl?.durationMs ?? 0,
      };
    }
    return byStory[id];
  };

  // Pre-seed buckets so every entity exists in map
  for (const id of charById.keys()) ensureChar(id);
  for (const id of placeById.keys()) ensurePlace(id);
  for (const id of worldById.keys()) ensureWorld(id);
  for (const id of storyById.keys()) ensureStory(id);

  // 1. Character Relationships (bidirectional)
  for (const rel of relationships) {
    const toTarget = charLink(rel.targetCharacterId, {
      relationLabel: rel.label,
      direction: rel.direction === "mutual" ? "mutual" : "outgoing",
      notes: rel.description,
      href: `${path}/relationships?relationship=${rel.id}`,
    });
    const toSource = charLink(rel.sourceCharacterId, {
      relationLabel: rel.reverseLabel || rel.label,
      direction: rel.direction === "mutual" ? "mutual" : "incoming",
      notes: rel.description,
      href: `${path}/relationships?relationship=${rel.id}`,
    });
    if (toTarget) pushUnique(ensureChar(rel.sourceCharacterId).characters, toTarget);
    if (toSource) pushUnique(ensureChar(rel.targetCharacterId).characters, toSource);
  }

  // 2. Place Connections (bidirectional)
  for (const conn of connections) {
    const toTarget = placeLink(conn.targetLocationId, {
      relationLabel: conn.label,
      direction: conn.direction === "mutual" ? "mutual" : "outgoing",
      notes: conn.description,
      href: `${path}/places?connection=${conn.id}`,
    });
    const toSource = placeLink(conn.sourceLocationId, {
      relationLabel: conn.reverseLabel || conn.label,
      direction: conn.direction === "mutual" ? "mutual" : "incoming",
      notes: conn.description,
      href: `${path}/places?connection=${conn.id}`,
    });
    if (toTarget) pushUnique(ensurePlace(conn.sourceLocationId).places, toTarget);
    if (toSource) pushUnique(ensurePlace(conn.targetLocationId).places, toSource);
  }

  // 3. Place Profiles -> Characters, Stories, Region World Record (bidirectional!)
  for (const loc of placeById.values()) {
    const pBundle = ensurePlace(loc.id);
    for (const chId of loc.placeProfile.linkedCharacterIds ?? []) {
      const cLink = charLink(chId);
      const pLink = placeLink(loc.id);
      if (cLink) pushUnique(pBundle.characters, cLink);
      if (pLink) pushUnique(ensureChar(chId).places, pLink);
    }
    for (const stId of loc.placeProfile.linkedStoryIds ?? []) {
      const sLink = storyLink(stId);
      const pLink = placeLink(loc.id);
      if (sLink) pushUnique(pBundle.stories, sLink);
      if (pLink && storyById.has(stId)) pushUnique(ensureStory(stId).places, pLink);
    }
    if (loc.details.regionId && worldById.has(loc.details.regionId)) {
      const wLink = worldLink(loc.details.regionId);
      const pLink = placeLink(loc.id);
      if (wLink) pushUnique(pBundle.worldRecords, wLink);
      if (pLink) pushUnique(ensureWorld(loc.details.regionId).places, pLink);
    }
  }

  // 4. World Codex Profiles -> Characters, Places, Stories, & Bidirectional World Relations!
  for (const rec of worldById.values()) {
    const wBundle = ensureWorld(rec.id);
    for (const chId of rec.profile.linkedCharacterIds ?? []) {
      const cLink = charLink(chId);
      const wLink = worldLink(rec.id);
      if (cLink) pushUnique(wBundle.characters, cLink);
      if (wLink) pushUnique(ensureChar(chId).worldRecords, wLink);
    }
    for (const locId of rec.profile.linkedLocationIds ?? []) {
      const pLink = placeLink(locId);
      const wLink = worldLink(rec.id);
      if (pLink) pushUnique(wBundle.places, pLink);
      if (wLink) pushUnique(ensurePlace(locId).worldRecords, wLink);
    }
    for (const stId of rec.profile.linkedStoryIds ?? []) {
      const sLink = storyLink(stId);
      const wLink = worldLink(rec.id);
      if (sLink) pushUnique(wBundle.stories, sLink);
      if (wLink && storyById.has(stId)) pushUnique(ensureStory(stId).worldRecords, wLink);
    }
    for (const rel of rec.profile.relations ?? []) {
      const outLink = worldLink(rel.recordId, {
        relationLabel: rel.label,
        direction: "outgoing",
        notes: rel.notes,
      });
      const inLink = worldLink(rec.id, {
        relationLabel: rel.label,
        direction: "incoming",
        notes: rel.notes,
      });
      if (outLink) pushUnique(wBundle.worldRecords, outLink);
      if (inLink && worldById.has(rel.recordId)) {
        pushUnique(ensureWorld(rel.recordId).worldRecords, inLink);
      }
    }
  }

  // 5. Storyboard Scene & Shot Usage (connects Scenes, Cast, Locations, Props!)
  for (const row of usage) {
    const sceneBucket = (byScene[row.sceneId] ??= {
      location: null,
      cast: [],
      props: [],
      worldRecords: [],
    });
    const stBucket = ensureStory(row.storyId);
    const sceneLink: ConnectedEntityLink = {
      id: row.sceneId,
      entityType: "scene",
      title: row.scene,
      subtitle: row.story,
      summary: row.shot ? `${row.story} · ${row.shot}` : row.story,
      imageId: null,
      href: `${path}/stories/${row.storyId}?scene=${row.sceneId}${row.shotId ? `&shot=${row.shotId}` : ""}`,
    };

    const loc = row.location ? placeByVersionId.get(row.location) : undefined;
    if (loc) {
      const pLink = placeLink(loc.id);
      if (pLink) {
        sceneBucket.location = pLink;
        pushUnique(stBucket.places, pLink);
      }
      pushUnique(ensurePlace(loc.id).stories, sceneLink);
      for (const wRec of ensurePlace(loc.id).worldRecords) {
        pushUnique(sceneBucket.worldRecords, wRec);
      }
    }

    for (const charVerId of row.cast) {
      const ch = charByVersionId.get(charVerId);
      if (!ch) continue;
      const cLink = charLink(ch.id);
      if (cLink) {
        pushUnique(sceneBucket.cast, cLink);
        pushUnique(stBucket.characters, cLink);
      }
      pushUnique(ensureChar(ch.id).stories, sceneLink);
      if (loc) {
        const pLink = placeLink(loc.id);
        if (pLink) pushUnique(ensureChar(ch.id).places, pLink);
        if (cLink) pushUnique(ensurePlace(loc.id).characters, cLink);
      }
      for (const wRec of ensureChar(ch.id).worldRecords) {
        pushUnique(sceneBucket.worldRecords, wRec);
      }
    }

    for (const propVerId of row.props) {
      const rec = worldByVersionId.get(propVerId);
      if (!rec) continue;
      const wLink = worldLink(rec.id);
      if (wLink) {
        pushUnique(sceneBucket.props, wLink);
        pushUnique(stBucket.worldRecords, wLink);
      }
      pushUnique(ensureWorld(rec.id).stories, sceneLink);
    }
  }

  return { byCharacter, byPlace, byWorldRecord, byStory, byScene };
}
