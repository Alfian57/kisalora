import { describe, expect, it } from "vitest";
import {
  allUnlockedSelection,
  marqueeSelection,
  pruneSelection,
  rangeSelection,
  singleSelection,
  toggleSelection,
} from "@/app/[locale]/(studio)/studio/universes/[id]/stories/[storyId]/sequencer/selection";
import { clipSchema, emptyComposition, type Clip } from "@/modules/timeline/composition";
import {
  computeAutoLayout,
  computeEdgeCurve,
  computeInitialPositions,
  NODE_HEIGHT,
  NODE_WIDTH,
} from "@/app/[locale]/(studio)/studio/universes/[id]/relationships/graph-layout";
import type { GraphCharacterNode, RelationshipItem } from "@/modules/story/relationship-contracts";

function node(id: string, graphX: number | null = null, graphY: number | null = null): GraphCharacterNode {
  return {
    id,
    name: `Char ${id}`,
    imageId: null,
    activeVersionId: null,
    identity: "",
    approved: false,
    version: 1,
    persona: {
      archetype: "",
      summary: "",
      voiceTone: "",
      coreDrive: "",
      flaw: "",
      secret: "",
      catchphrases: [],
      tags: [],
      mbti: "",
      alignment: "",
      spectrums: [],
      arcs: [],
    },
    personaRevision: 1,
    graphX,
    graphY,
  } as unknown as GraphCharacterNode;
}

function edge(src: string, dst: string): RelationshipItem {
  return {
    id: `${src}-${dst}`,
    universeId: "u1",
    sourceCharacterId: src,
    targetCharacterId: dst,
    label: "knows",
    reverseLabel: "",
    category: "ally",
    direction: "oneWay",
    status: "active",
    strength: 3,
    description: "",
    storyLinks: [],
    revision: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  } as RelationshipItem;
}

describe("relationship graph-layout geometry (TEST-P2-1)", () => {
  it("preserves explicit node coordinates and places missing nodes in a ring", () => {
    const pos = computeInitialPositions([node("a", 10, 20), node("b"), node("c")]);
    expect(pos.a).toEqual({ x: 10, y: 20 });
    expect(Number.isFinite(pos.b!.x)).toBe(true);
    expect(Number.isFinite(pos.c!.y)).toBe(true);
    expect(pos.b).not.toEqual(pos.c);
  });

  it("handles empty, single, small-ring (2-4), and hub-and-spoke (>=5) auto-layouts", () => {
    expect(computeAutoLayout([], [])).toEqual({});
    expect(computeAutoLayout([node("only")], [])).toEqual({ only: { x: 360, y: 240 } });

    const ring = computeAutoLayout([node("a"), node("b"), node("c")], [edge("a", "b")]);
    expect(Object.keys(ring)).toHaveLength(3);

    const hubNodes = [node("h"), node("n1"), node("n2"), node("n3"), node("n4")];
    const hubEdges = [edge("h", "n1"), edge("h", "n2"), edge("h", "n3")];
    const hub = computeAutoLayout(hubNodes, hubEdges);
    expect(hub.h).toEqual({
      x: Math.round(500 - NODE_WIDTH / 2),
      y: Math.round(320 - NODE_HEIGHT / 2),
    });
    expect(Object.keys(hub)).toHaveLength(5);
  });

  it("computes distinct quadratic curves for parallel edges", () => {
    const src = { x: 100, y: 100 };
    const dst = { x: 500, y: 100 };
    const single = computeEdgeCurve(src, dst, 0, 1);
    const p0 = computeEdgeCurve(src, dst, 0, 2);
    const p1 = computeEdgeCurve(src, dst, 1, 2);

    expect(single.path).toContain("M ");
    expect(single.path).toContain("Q ");
    expect(p0.control).not.toEqual(p1.control);
    expect(p0.labelY).not.toEqual(p1.labelY);
  });
});

describe("sequencer selection helpers (TEST-P2-2)", () => {
  const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const mkClip = (n: number, trackId: Clip["trackId"], startMs: number, durationMs = 1000) =>
    clipSchema.parse({
      id: uid(n),
      trackId,
      assetId: uid(100 + n),
      shotId: null,
      text: "",
      startMs,
      durationMs,
      sourceMs: 0,
      fadeInMs: 0,
      fadeOutMs: 0,
      x: 0,
      y: 0,
      scale: 1,
      rotation: 0,
      opacity: 1,
      gain: 1,
      muted: false,
      crop: { top: 0, right: 0, bottom: 0, left: 0 },
    });

  it("supports single, toggle, range, allUnlocked, prune, and marquee selection", () => {
    const c1 = mkClip(1, "V1", 0);
    const c2 = mkClip(2, "V1", 1000);
    const c3 = mkClip(3, "V1", 2000);
    const lockedClip = mkClip(4, "A1", 0);
    const data = {
      ...emptyComposition(),
      tracks: [
        { id: "V1" as const, locked: false, muted: false, hidden: false, solo: false, gain: 1 },
        { id: "A1" as const, locked: true, muted: false, hidden: false, solo: false, gain: 1 },
      ],
      clips: [c1, c2, c3, lockedClip],
    };

    const s1 = singleSelection(c1.id);
    expect([...s1.ids]).toEqual([c1.id]);

    const toggled = toggleSelection(s1, c3);
    expect([...toggled.ids].sort()).toEqual([c1.id, c3.id]);
    const untoggled = toggleSelection(toggled, c3);
    expect([...untoggled.ids]).toEqual([c1.id]);

    const ranged = rangeSelection(data, s1, c3);
    expect([...ranged.ids].sort()).toEqual([c1.id, c2.id, c3.id]);

    const unlocked = allUnlockedSelection(data);
    expect(unlocked.ids.has(lockedClip.id)).toBe(false);
    expect(unlocked.ids.size).toBe(3);

    const pruned = pruneSelection(
      { ...data, clips: [c2] },
      ranged,
    );
    expect([...pruned.ids]).toEqual([c2.id]);
    expect(pruned.primary).toBe(c2.id);

    const marquee = marqueeSelection(data, ["V1", "A1"], 500, 1500);
    expect([...marquee.ids].sort()).toEqual([c1.id, c2.id]);
  });
});
