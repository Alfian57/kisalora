import type { WorldDetails, scenes, shots, stories } from "@/db/schema";
import type { CharacterProfile, LocationDetails } from "./production";

type CastMember = { name: string; identity: string; appearance: string; profile: CharacterProfile };
type WorldVersion = { title: string; description: string; details: WorldDetails };

export function buildPrompt(
  shot: typeof shots.$inferSelect, scene: typeof scenes.$inferSelect, story: typeof stories.$inferSelect,
  cast: CastMember[], location: { name?: string; description: string; details: LocationDetails } | undefined,
  props: (WorldVersion & { id: string })[], style?: WorldVersion,
) {
  const camera = shot.production;
  const look = style?.details;
  const space = location?.details;
  return [
    shot.action, shot.camera, camera.framing, camera.lens, camera.movement, camera.lighting, camera.sound, camera.notes,
    scene.summary, story.style, style?.title, style?.description, look?.medium, look?.camera, look?.palette,
    look?.mood, look?.lighting, look?.aspectRatio, look?.constraints,
    location?.name, location?.description, space?.region, space?.space, space?.landmarks, space?.time, space?.weather,
    space?.lighting, space?.sound, space?.constraints,
    ...cast.map(({ name, identity, appearance, profile }) => {
      const state = profile.states?.find(({ storyId }) => storyId === story.id);
      return [name, identity, appearance, profile.build, profile.face, profile.hair, profile.marks,
        profile.constraints, state?.outfit || profile.outfit, profile.accessories, state?.emotion, state?.condition, profile.personality, profile.charisma, profile.speech, profile.voiceDirection]
        .filter(Boolean).join(". ");
    }),
    ...props.map(({ title, description, id, details }) => {
      const item = camera.props?.find(({ versionId }) => versionId === id);
      const history = details.history?.findLast(({ storyId }) => storyId === story.id);
      return [title, description, item?.condition || history?.condition || details.condition].filter(Boolean).join(". ");
    }),
    ...Object.values(scene.before), scene.transition,
  ].filter(Boolean).join("\n\n");
}
