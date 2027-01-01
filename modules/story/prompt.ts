import { shotScreenDirection } from "@/modules/story/video-guardrails";
import type { SceneState, WorldDetails, scenes, shots, stories } from "@/db/schema";
import { compilePromptWithHarness } from "@/modules/ai/prompt-harness";
import { buildCameraPromptSnippet } from "./camera-angles";
import type { CharacterProfile, LocationDetails } from "./production";

type CastMember = { name: string; identity: string; appearance: string; profile: CharacterProfile };
type WorldVersion = { title: string; description: string; details: WorldDetails };

function formatLabeledState(state: SceneState | undefined | null): string {
  if (!state) return "";
  const entries = [
    state.outfit && `outfit: ${state.outfit}`,
    state.props && `held props: ${state.props}`,
    state.time && `time of day: ${state.time}`,
    state.weather && `weather: ${state.weather}`,
    state.lighting && `lighting: ${state.lighting}`,
    state.condition && `condition: ${state.condition}`,
    state.mood && `mood: ${state.mood}`,
    ...Object.entries(state.custom ?? {})
      .filter(([, val]) => Boolean(val?.trim()))
      .map(([k, val]) => `${k}: ${val.trim()}`),
  ].filter(Boolean);
  return entries.join(", ");
}

/**
 * Produces clean, structured visual shot direction WITHOUT running the prompt harness
 * (eliminating the double-harness truncation bug when createQuote compiles the final prompt)
 * and deliberately excludes audio cues (`shot.production.sound`) from visual generation.
 */
export function buildShotDirectionSummary(
  shot: typeof shots.$inferSelect,
  scene: typeof scenes.$inferSelect,
  options?: {
    effectiveBeforeState?: SceneState;
    continuityWeave?: string;
    locationSpace?: "interior" | "exterior" | "both";
    axisSide?: "left" | "right" | null;
  },
): string {
  const camera = shot.production;
  const resolvedMode = camera.cameraAngleMode ?? scene.cameraAngleMode ?? "auto";
  const resolvedAngle = camera.cameraAngle ?? scene.cameraAngle ?? null;
  const resolvedAxisSide = camera.spatialBlocking?.axisSide ?? options?.axisSide ?? null;
  const structuredCamera = buildCameraPromptSnippet({
    mode: resolvedMode,
    angle: resolvedAngle,
    movement: camera.cameraMovement ?? null,
    lens: camera.cameraLens ?? null,
    axisSide: resolvedAxisSide,
    fallbackAutoInput: {
      action: shot.visualPrompt?.trim() || shot.action,
      shotIndex: Math.max(0, (shot.position ?? 1) - 1),
      locationSpace: options?.locationSpace,
      axisSide: resolvedAxisSide ?? undefined,
    },
  });
  const cameraBlock = [
    structuredCamera,
    shot.camera,
    camera.framing && `framing: ${camera.framing}`,
    camera.lens && `lens: ${camera.lens}`,
    camera.movement && `camera motion: ${camera.movement}`,
    camera.lighting && `lighting: ${camera.lighting}`,
    shotScreenDirection(shot) && shotScreenDirection(shot) !== "neutral"
      ? `screen direction: ${shotScreenDirection(shot)}`
      : "",
  ].filter(Boolean).join(", ");

  const stateText = formatLabeledState(options?.effectiveBeforeState ?? scene.before);
  const coreVisual = shot.visualPrompt?.trim() || shot.action;

  return [
    shot.title ? `Shot "${shot.title}": ${coreVisual}` : coreVisual,
    shot.visualPrompt?.trim() && shot.action && shot.visualPrompt.trim() !== shot.action
      ? `Beat action: ${shot.action}`
      : "",
    cameraBlock ? `Camera & optics: ${cameraBlock}` : "",
    camera.notes ? `Director note: ${camera.notes}` : "",
    stateText ? `Scene continuity state: ${stateText}` : "",
    scene.summary ? `Scene beat: ${scene.summary}` : "",
    options?.continuityWeave || shot.continuityMeta?.continuityWeave || scene.continuitySnapshot?.bridgeArrivalNote || "",
  ].filter(Boolean).join(". ");
}

export function buildPrompt(
  shot: typeof shots.$inferSelect,
  scene: typeof scenes.$inferSelect,
  story: typeof stories.$inferSelect,
  cast: CastMember[],
  location: { name?: string; description: string; details: LocationDetails } | undefined,
  props: (WorldVersion & { id: string })[],
  style?: WorldVersion,
  universeMeta?: {
    name?: string;
    genre?: string;
    visualStyleDirective?: string;
    continuityAnchor?: string;
    effectiveBeforeState?: SceneState;
    locationConnections?: string[];
  },
) {
  const camera = shot.production;
  const userDirection = buildShotDirectionSummary(shot, scene, {
    effectiveBeforeState: universeMeta?.effectiveBeforeState,
  });

  const compiled = compilePromptWithHarness({
    feature: "shot",
    kind: "image",
    userPrompt: userDirection,
    continuityAnchor: universeMeta?.continuityAnchor,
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
            activeEmotion: state?.emotion,
            activeCondition: state?.condition,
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
              connections: universeMeta?.locationConnections ?? [],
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
