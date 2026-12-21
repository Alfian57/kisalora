import "server-only";
import {
  characters, characterVersions, dialogueLines, locations, locationVersions, scenes, shots, stories,
  storyTimelines, worldRecords, worldRecordVersions,
} from "@/db/schema";
import type { PlanLimits } from "@/modules/plans/catalog";
import { enforceCount, type Transaction } from "@/modules/plans/entitlements";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { copyDemoMedia } from "./demo-media";

const example = {
  en: {
    characterIdentity: "Elara is an adult forest archivist who searches for lost manuscripts.",
    appearance: "Short dark wavy hair, a sage cloak, and a small amber pendant.",
    location: "Forest Library",
    description: "Ancient roots surround a warmly lit stone doorway above a shallow forest stream.",
    story: "The Archive Reveals",
    synopsis: "Elara finds a forgotten library after following a clue through the forest.",
    scene: "The Hidden Library",
    line: "I knew the archive would remember.",
    pendant: "Amber pendant",
    profile: {
      role: "Forest archivist", goals: "Recover the names of places that no longer appear on maps.",
      fears: "Being the only person who remembers a lost story.", charisma: "Soft-spoken curiosity draws people in.",
      speech: "Quiet, precise, with pauses before each discovery.",
    },
    shots: [
      { title: "The entrance", action: "Show the golden entrance among the tree roots.", camera: "Wide establishing shot" },
      { title: "Elara arrives", action: "Elara climbs the damp stone steps.", camera: "Slow tracking shot" },
      { title: "The clue", action: "Elara turns the amber pendant toward the light.", camera: "Close-up" },
    ],
  },
  id: {
    characterIdentity: "Elara adalah arsiparis hutan dewasa yang mencari naskah-naskah hilang.",
    appearance: "Rambut pendek bergelombang, jubah hijau lembut, dan liontin ambar kecil.",
    location: "Perpustakaan Hutan",
    description: "Akar pohon purba mengelilingi pintu batu bercahaya hangat di atas aliran sungai dangkal.",
    story: "Rahasia Arsip Terungkap",
    synopsis: "Elara menemukan perpustakaan terlupakan setelah mengikuti petunjuk di hutan.",
    scene: "Perpustakaan Tersembunyi",
    line: "Aku tahu arsip ini masih mengingatnya.",
    pendant: "Liontin ambar",
    profile: {
      role: "Arsiparis hutan", goals: "Temukan kembali nama tempat yang hilang dari peta.",
      fears: "Menjadi satu-satunya orang yang mengingat kisah yang hilang.", charisma: "Rasa ingin tahunya mengundang orang untuk bercerita.",
      speech: "Pelan dan jelas, dengan jeda sebelum mengungkap penemuan.",
    },
    shots: [
      { title: "Pintu masuk", action: "Perlihatkan pintu keemasan di antara akar pohon.", camera: "Shot lebar pembuka" },
      { title: "Elara tiba", action: "Elara menaiki tangga batu yang lembap.", camera: "Kamera mengikuti perlahan" },
      { title: "Petunjuk", action: "Elara mengarahkan liontin ambar ke cahaya.", camera: "Close-up" },
    ],
  },
};

export async function seedVerdant(
  tx: Transaction, ownerId: string, universeId: string, language: string, limits: PlanLimits, written: string[],
) {
  const indonesian = new Intl.Locale(language).language === "id";
  const copy = indonesian ? example.id : example.en;
  for (const limit of [limits.characters, limits.locations, limits.stories, limits.scenes]) {
    enforceCount(0, limit);
  }
  enforceCount(copy.shots.length - 1, limits.shots);
  const approvedAt = new Date();
  const media = await copyDemoMedia(tx, ownerId, universeId, limits, indonesian, written);
  const [character] = await tx.insert(characters).values({ universeId, name: "Elara" }).returning({ id: characters.id });
  const [characterVersion] = await tx.insert(characterVersions).values({
    characterId: character.id, version: 1, identity: copy.characterIdentity, appearance: copy.appearance,
    approvedAt, imageId: media.character, profile: copy.profile,
  }).returning({ id: characterVersions.id });
  const [location] = await tx.insert(locations).values({ universeId, name: copy.location }).returning({ id: locations.id });
  const [locationVersion] = await tx.insert(locationVersions).values({
    locationId: location.id, version: 1, description: copy.description, approvedAt,
    imageId: media.shots[0], details: { space: "exterior", time: indonesian ? "Senja" : "Dusk" },
  }).returning({ id: locationVersions.id });
  const [story] = await tx.insert(stories).values({
    universeId, title: copy.story, synopsis: copy.synopsis, language, season: 1, episode: 1,
  }).returning({ id: stories.id });
  const [scene] = await tx.insert(scenes).values({
    storyId: story.id, position: 1, title: copy.scene, locationVersionId: locationVersion.id,
  }).returning({ id: scenes.id });
  const [record] = await tx.insert(worldRecords).values({ universeId, kind: "prop", activeVersion: 1 }).returning();
  const [prop] = await tx.insert(worldRecordVersions).values({
    recordId: record.id, version: 1, title: copy.pendant, referenceId: media.shots[2], approvedAt,
    details: { ownerId: character.id, locationId: location.id },
  }).returning();
  const seededShots = await tx.insert(shots).values(copy.shots.map((shot, index) => ({
    ...shot, sceneId: scene.id, position: index + 1, durationMs: 5000,
    characterVersionId: index === 0 ? null : characterVersion.id,
    production: { pictureId: media.shots[index], status: "approved" as const,
      props: index === 2 ? [{ versionId: prop.id, ownerId: character.id }] : [] },
  }))).returning({ id: shots.id, position: shots.position });
  seededShots.sort((a, b) => a.position - b.position);
  const dialogue = { text: copy.line, startMs: 700, endMs: 3700 };
  await tx.insert(dialogueLines).values({
    ...dialogue, storyId: story.id, shotId: seededShots[2].id, speaker: "Elara",
    spokenLanguage: indonesian ? "id" : "en", voiceProfileCode: "default", voiceProfileVersion: 1,
  });
  const composition = emptyComposition();
  composition.clips = seededShots.map((shot, index) => ({
    ...createClip("V1", index * 5000, 5000, media.shots[index]), shotId: shot.id,
  }));
  composition.clips.push({
    ...createClip("C1", 10000 + dialogue.startMs, dialogue.endMs - dialogue.startMs, null, dialogue.text),
    shotId: seededShots[2].id,
  });
  await tx.insert(storyTimelines).values({ storyId: story.id, composition, updatedBy: ownerId });
  return media.shots[0];
}
