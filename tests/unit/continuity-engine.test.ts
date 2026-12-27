import { describe, expect, it } from "vitest";
import { castReferencesForShot } from "@/modules/ai/reference-caster";
import { findTransitionSafeSplitMs } from "@/modules/render/render-composition";
import {
  analyzeSceneTransition,
  computeInheritedSceneState,
  type SceneBridgeNode,
} from "@/modules/story/continuity-bridge";
import { assembleStoryboard, type EditorScene, type Media } from "@/modules/timeline/assembly";
import { createClip, emptyComposition } from "@/modules/timeline/composition";

describe("Scene-to-Scene Continuity Engine & Sequencer Bridge", () => {
  it("detects abrupt bridge-to-room teleportation and generates a Bridge Shot + Arrival Weave + J-Cut", () => {
    const bridgeScene: SceneBridgeNode = {
      id: "scene-1",
      position: 1,
      title: "Crossing the Stone Bridge",
      summary: "Aria walks briskly across the foggy stone bridge at dusk.",
      transition: "",
      locationVersionId: "loc-bridge",
      locationId: "loc-bridge-id",
      locationName: "Old Stone Bridge",
      locationDescription: "Exterior foggy stone bridge spanning a river.",
      before: { outfit: "rain-soaked green cloak", time: "dusk" },
      after: { outfit: "rain-soaked green cloak", props: "brass lantern", time: "dusk" },
      continuitySnapshot: {},
      lastShot: {
        id: "shot-1-end",
        title: "Walking across bridge",
        action: "Aria walks forward across the wet stone bridge carrying her brass lantern.",
        camera: "Medium tracking shot",
        characterVersionId: "char-aria",
        pictureId: null,
        videoId: null,
        tailFrameAssetId: null,
      },
    };

    const roomScene: SceneBridgeNode = {
      id: "scene-2",
      position: 2,
      title: "Inside the Archive Room",
      summary: "Aria searches the wooden bookshelves inside the archive room.",
      transition: "",
      locationVersionId: "loc-room",
      locationId: "loc-room-id",
      locationName: "Archive Room",
      locationDescription: "Interior candlelit room lined with tall shelves.",
      before: { outfit: "dry formal jacket", time: "midnight" },
      after: {},
      continuitySnapshot: {},
      firstShot: {
        id: "shot-2-start",
        title: "Inspecting shelves",
        action: "Aria stands inside the room flipping through an old manuscript.",
        camera: "Medium shot",
        characterVersionId: "char-aria",
        pictureId: null,
        videoId: null,
      },
    };

    const diagnosis = analyzeSceneTransition(bridgeScene, roomScene);
    expect(diagnosis.severity).toBe("jump_detected");
    expect(diagnosis.smoothnessScore).toBeLessThan(60);
    expect(diagnosis.issues.some((i) => i.code === "EXTERIOR_TO_INTERIOR_TELEPORT")).toBe(true);
    expect(diagnosis.issues.some((i) => i.code === "TIME_LIGHTING_JUMP")).toBe(true);
    expect(diagnosis.issues.some((i) => i.code === "STATE_OUTFIT_MISMATCH")).toBe(true);
    expect(diagnosis.suggestedCutGrammar).toBe("j-cut");
    expect(diagnosis.suggestedAudioPreLapMs).toBe(800);
    expect(diagnosis.suggestedBridgeShot.title).toContain("Old Stone Bridge");
    expect(diagnosis.suggestedArrivalWeave).toContain("rain-soaked green cloak");
  });

  it("scores smooth when arrival beat, location connection, matching state, and visual anchor exist", () => {
    const prev: SceneBridgeNode = {
      id: "scene-1",
      position: 1,
      title: "Bridge Approach",
      summary: "Walking off the bridge.",
      transition: "",
      locationVersionId: "loc-1",
      locationId: "l1",
      locationName: "Stone Bridge",
      locationDescription: "Exterior bridge.",
      before: { outfit: "green cloak", time: "dusk" },
      after: { outfit: "green cloak", time: "dusk" },
      continuitySnapshot: {},
      lastShot: {
        id: "sh-1",
        title: "End of bridge",
        action: "Aria reaches the end of the bridge.",
        camera: "Wide shot",
        characterVersionId: "c1",
        pictureId: "img-1",
        videoId: "vid-1",
        tailFrameAssetId: "tail-1",
      },
    };
    const next: SceneBridgeNode = {
      id: "scene-2",
      position: 2,
      title: "Entering Archive Room",
      summary: "Aria pushes open the oak doorway into the archive room.",
      transition: "J-Cut",
      locationVersionId: "loc-2",
      locationId: "l2",
      locationName: "Archive Room",
      locationDescription: "Interior room.",
      before: { outfit: "green cloak", time: "dusk" },
      after: {},
      continuitySnapshot: { cutGrammar: "j-cut", audioPreLapMs: 800 },
      firstShot: {
        id: "sh-2",
        title: "Doorway entry",
        action: "Aria pushes open the doorway and steps across the threshold into the archive room.",
        camera: "Over-the-shoulder medium shot",
        characterVersionId: "c1",
        pictureId: null,
        videoId: null,
      },
    };
    const diagnosis = analyzeSceneTransition(prev, next, {
      locationConnectionNote: "Bridge gatehouse stair -> Archive oak door (30 seconds)",
    });
    expect(diagnosis.severity).toBe("smooth");
    expect(diagnosis.smoothnessScore).toBeGreaterThanOrEqual(85);
  });

  it("inherits unresolved state_after fields into next scene before while keeping explicit overrides", () => {
    const inherited = computeInheritedSceneState(
      { outfit: "wet green cloak", props: "lantern", time: "dusk", weather: "drizzle" },
      { time: "late dusk" },
    );
    expect(inherited.effectiveBefore.outfit).toBe("wet green cloak");
    expect(inherited.effectiveBefore.props).toBe("lantern");
    expect(inherited.effectiveBefore.weather).toBe("drizzle");
    expect(inherited.effectiveBefore.time).toBe("late dusk");
    expect(inherited.inheritedKeys).toContain("outfit");
    expect(inherited.overriddenKeys).toContain("time");
  });

  it("casts angle-matched character turnaround slots and prioritizes previous tail frame first", () => {
    const character = {
      id: "c1",
      versionId: "cv1",
      name: "Aria",
      identity: "Scout",
      appearance: "Green cloak",
      profile: {},
      persona: {},
      imageId: "portrait-id",
      slots: [
        { slot: "front", assetId: "slot-front", notes: "" },
        { slot: "back", assetId: "slot-back", notes: "" },
        { slot: "faceDetail", assetId: "slot-face", notes: "" },
        { slot: "outfitDetail", assetId: "slot-outfit", notes: "" },
      ],
      relationships: [],
    };

    const enteringCast = castReferencesForShot({
      directionText: "Over-the-shoulder shot from behind as Aria enters the doorway",
      maxReferences: 4,
      previousTailFrameId: "tail-prev-shot",
      characters: [character],
      locations: [{ id: "l1", versionId: "lv1", name: "Archive", description: "Hall", details: {}, placeProfile: {}, imageId: "loc-img", connections: [] }],
      props: [],
    });
    expect(enteringCast.assetIds[0]).toBe("tail-prev-shot");
    expect(enteringCast.assetIds).toContain("slot-back");
    expect(enteringCast.assetIds).toContain("loc-img");

    const closeupCast = castReferencesForShot({
      directionText: "Extreme close-up on Aria's emotional expression and eyes",
      maxReferences: 2,
      characters: [character],
      locations: [],
      props: [],
    });
    expect(closeupCast.assetIds[0]).toBe("slot-face");
  });

  it("assembles storyboard holding tailFrameAssetId (not Frame 0), adding J-Cut pre-lap, fades, and markers", () => {
    const media = new Map<string, Media>([
      ["vid-1", { id: "vid-1", type: "video", durationMs: 5000, name: "Bridge walk", mock: false }],
      ["pic-1", { id: "pic-1", type: "image", durationMs: null, name: "Bridge frame 0", mock: false }],
      ["tail-1", { id: "tail-1", type: "image", durationMs: null, name: "Bridge LAST frame", mock: false, parentAssetId: "vid-1" }],
      ["pic-2", { id: "pic-2", type: "image", durationMs: null, name: "Room doorway", mock: false }],
      ["aud-2", { id: "aud-2", type: "audio", durationMs: 2000, name: "Room dialogue", mock: false }],
    ]);

    const scenes: EditorScene[] = [
      {
        id: "sc-1",
        title: "Bridge Walk",
        shots: [
          {
            id: "sh-1",
            title: "Walk",
            durationMs: 7000,
            approved: true,
            videoId: "vid-1",
            pictureId: "pic-1",
            tailFrameAssetId: "tail-1",
            dialogue: [],
          },
        ],
      },
      {
        id: "sc-2",
        title: "Archive Entry",
        transition: "J-Cut",
        continuitySnapshot: { cutGrammar: "j-cut", audioPreLapMs: 800 },
        shots: [
          {
            id: "sh-2",
            title: "Enter",
            durationMs: 5000,
            approved: true,
            pictureId: "pic-2",
            dialogue: [{ text: "Finally made it inside.", speaker: "Narrator", audioId: "aud-2", startMs: 0, endMs: 2000 }],
          },
        ],
      },
    ];

    const { result, missingMs } = assembleStoryboard(scenes, media);
    expect(result.markers.length).toBe(3);
    expect(missingMs).toBe(1500);

    const v1Clips = result.clips.filter((c) => c.trackId === "V1");
    // Shot 1 ends at 5000, with a 500ms hold and a 1500ms gap before Shot 2.
    expect(v1Clips).toHaveLength(3);
    expect(v1Clips[1]!.assetId).toBe("tail-1");
    expect(v1Clips[1]!.durationMs).toBe(500);
    expect(v1Clips[2]!.transitionIn?.kind).toBe("dissolve");

    const audioClip = result.clips.find((c) => c.trackId === "A1");
    expect(audioClip).toBeDefined();
    // J-Cut pre-laps 800ms BEFORE Scene 2's 7000ms boundary -> starts at 6200ms!
    expect(audioClip!.startMs).toBe(6200);
    expect(audioClip!.fadeInMs).toBe(80);
    expect(audioClip!.fadeOutMs).toBe(80);
  });

  it("picks a transition-safe chunk split timestamp so render chunks never bisect transitions", () => {
    const comp = emptyComposition();
    for (let i = 0; i < 20; i += 1) {
      const clip = createClip("V1", i * 1000, 1000, `asset-${i}`);
      if (i === 10) {
        clip.transitionIn = { kind: "dissolve", durationMs: 600 };
      }
      comp.clips.push(clip);
    }
    const splitMs = findTransitionSafeSplitMs(comp, 20_000);
    // Transition zone around clip 10 is (9400, 10600); split MUST be outside that window!
    expect(splitMs <= 9400 || splitMs >= 10600).toBe(true);
  });
});
