import type { WorldDetails, scenes, shots, stories } from "@/db/schema";
import { compilePromptWithHarness } from "@/modules/ai/prompt-harness";
import type { CharacterProfile, LocationDetails } from "./production";

type CastMember = { name: string; identity: string; appearance: string; profile: CharacterProfile };
type WorldVersion = { title: string; description: string; details: WorldDetails };

export function buildPrompt(
  shot: typeof shots.$inferSelect,
  scene: typeof scenes.$inferSelect,
  story: typeof stories.$inferSelect,
  cast: CastMember[],
  location: { name?: string; description: string; details: LocationDetails } | undefined,
  props: (WorldVersion & { id: string })[],
  style?: WorldVersion,
  universeMeta?: { name?: string; genre?: string; visualStyleDirective?: string },
) {
  const camera = shot.production;
  const userDirection = [
    shot.action,
    shot.camera,
    camera.framing,
    camera.lens,
    camera.movement,
    camera.lighting,
    camera.sound,
    camera.notes,
    scene.summary,
    ...Object.values(scene.before),
    scene.transition,
  ]
    .filter(Boolean)
    .join(". ");

  const compiled = compilePromptWithHarness({
    feature: "shot",
    kind: "image",
    userPrompt: userDirection,
    context: {
      universeName: universeMeta?.name || story.title,
      universeGenre: universeMeta?.genre || "",
      visualStyleDirective: universeMeta?.visualStyleDirective || undefined,
      projectLanguage: story.language,
      style: style
        ? {
            id: "style",
            kind: "style",
            title: style.title,
            description: style.description || story.style,
            details: style.details as Record<string, unknown>,
            profile: {},
          }
        : story.style
          ? {
              id: "story-style",
              kind: "style",
              title: "Story Style",
              description: story.style,
              details: {},
              profile: {},
            }
          : undefined,
      characters: cast.map((member, index) => {
        const state = member.profile.states?.find(({ storyId }) => storyId === story.id);
        return {
          id: `cast-${index}`,
          versionId: `cast-v-${index}`,
          name: member.name,
          identity: member.identity,
          appearance: member.appearance,
          profile: {
            ...member.profile,
            outfit: state?.outfit || member.profile.outfit,
          } as Record<string, unknown>,
          persona: {},
          imageId: null,
          slots: [],
          relationships: [],
        };
      }),
      locations: location
        ? [
            {
              id: "loc",
              versionId: "loc-v",
              name: location.name ?? "Location",
              description: location.description,
              details: location.details as Record<string, unknown>,
              placeProfile: {},
              imageId: null,
              connections: [],
            },
          ]
        : [],
      props: props.map(({ title, description, id, details }) => {
        const item = camera.props?.find(({ versionId }) => versionId === id);
        const history = details.history?.findLast(({ storyId }) => storyId === story.id);
        const cond = item?.condition || history?.condition || details.condition || "";
        return {
          id,
          kind: "prop",
          title,
          description: cond ? `${description} (${cond})` : description,
          details: details as Record<string, unknown>,
          profile: {},
        };
      }),
      worldLore: [],
      previousBeats: [],
      recommendedReferenceAssetIds: [],
      sources: [],
    },
  });

  return compiled.compiledPrompt;
}
