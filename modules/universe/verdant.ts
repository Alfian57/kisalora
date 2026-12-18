import "server-only";
import { characters, characterVersions, locations, locationVersions, scenes, shots, stories } from "@/db/schema";
import type { PlanLimits } from "@/modules/plans/catalog";
import { enforceCount, type Transaction } from "@/modules/plans/entitlements";

const example = {
  en: {
    characterIdentity: "Elara is an adult forest archivist who searches for lost manuscripts.",
    appearance: "Short dark wavy hair, a sage cloak, and a small amber pendant.",
    location: "Forest Library",
    description: "Ancient roots surround a warmly lit stone doorway above a shallow forest stream.",
    story: "The Archive Reveals",
    synopsis: "Elara finds a forgotten library after following a clue through the forest.",
    scene: "The Hidden Library",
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
    shots: [
      { title: "Pintu masuk", action: "Perlihatkan pintu keemasan di antara akar pohon.", camera: "Shot lebar pembuka" },
      { title: "Elara tiba", action: "Elara menaiki tangga batu yang lembap.", camera: "Kamera mengikuti perlahan" },
      { title: "Petunjuk", action: "Elara mengarahkan liontin ambar ke cahaya.", camera: "Close-up" },
    ],
  },
};

export async function seedVerdant(
  tx: Transaction, universeId: string, language: string, limits: PlanLimits,
) {
  const copy = new Intl.Locale(language).language === "id" ? example.id : example.en;
  for (const limit of [limits.characters, limits.locations, limits.stories, limits.scenes]) {
    enforceCount(0, limit);
  }
  enforceCount(copy.shots.length - 1, limits.shots);
  const approvedAt = new Date();

  const [character] = await tx.insert(characters).values({ universeId, name: "Elara" }).returning({ id: characters.id });
  const [characterVersion] = await tx.insert(characterVersions).values({
    characterId: character.id, version: 1, identity: copy.characterIdentity, appearance: copy.appearance, approvedAt,
  }).returning({ id: characterVersions.id });
  const [location] = await tx.insert(locations).values({ universeId, name: copy.location }).returning({ id: locations.id });
  const [locationVersion] = await tx.insert(locationVersions).values({
    locationId: location.id, version: 1, description: copy.description, approvedAt,
  }).returning({ id: locationVersions.id });
  const [story] = await tx.insert(stories).values({
    universeId, title: copy.story, synopsis: copy.synopsis, language,
  }).returning({ id: stories.id });
  const [scene] = await tx.insert(scenes).values({
    storyId: story.id, position: 1, title: copy.scene, locationVersionId: locationVersion.id,
  }).returning({ id: scenes.id });
  await tx.insert(shots).values(copy.shots.map((shot, index) => ({
    ...shot, sceneId: scene.id, position: index + 1, durationMs: 5000,
    characterVersionId: index === 0 ? null : characterVersion.id,
  })));
}
