import type { RetrievedCharacter, RetrievedLocation, RetrievedWorldEntry } from "./rag";

export type CastReferenceRole =
  | "keyframe"
  | "tail_frame"
  | "character_angle"
  | "character_portrait"
  | "location"
  | "prop";

export type CastReferenceItem = {
  assetId: string;
  role: CastReferenceRole;
  label: string;
  reason: string;
};

type SlotPriorityRule = {
  pattern: RegExp;
  slots: readonly string[];
  reason: string;
};

const CAMERA_SLOT_RULES: readonly SlotPriorityRule[] = [
  {
    pattern: /\b(close[- ]?up|ecu|macro|portrait|reaction|tears|whisper|wajah|ekspresi|tatapan|dekat)\b/i,
    slots: ["faceDetail", "expression", "front", "threeQuarter"],
    reason: "Close-up framing matched face & expression sheet",
  },
  {
    pattern: /\b(over[- ]?the[- ]?shoulder|ots|from behind|back view|walking away|entering|doorway|threshold|belakang|punggung|masuk pintu|memasuki)\b/i,
    slots: ["back", "threeQuarter", "outfitDetail", "bodyDetail"],
    reason: "Rear/entry angle matched back & outfit turnaround",
  },
  {
    pattern: /\b(profile|side view|side shot|tracking|crossing|walking across|bridge|samping|menyamping|berjalan melintas|jembatan)\b/i,
    slots: ["sideLeft", "sideRight", "pose", "bodyDetail", "threeQuarter"],
    reason: "Lateral/tracking shot matched side profile & pose sheet",
  },
  {
    pattern: /\b(outfit|costume|cloak|armor|coat|uniform|wardrobe|hands|holding|kostum|jubah|pakaian|memegang)\b/i,
    slots: ["outfitDetail", "bodyDetail", "front", "threeQuarter"],
    reason: "Wardrobe/prop focus matched outfit & body detail sheet",
  },
  {
    pattern: /\b(action|run|sprint|jump|fight|wide|full body|establishing|berlari|melompat|lebar)\b/i,
    slots: ["pose", "front", "bodyDetail", "threeQuarter"],
    reason: "Action/wide framing matched dynamic pose & full-body sheet",
  },
];

const DEFAULT_SLOT_ORDER = [
  "front",
  "threeQuarter",
  "faceDetail",
  "outfitDetail",
  "back",
  "sideLeft",
  "sideRight",
  "bodyDetail",
  "expression",
  "pose",
] as const;

export function selectAngleSlotOrder(directionText: string): {
  slots: string[];
  reason: string;
} {
  for (const rule of CAMERA_SLOT_RULES) {
    if (rule.pattern.test(directionText)) {
      const merged = [...rule.slots];
      for (const fallback of DEFAULT_SLOT_ORDER) {
        if (!merged.includes(fallback)) merged.push(fallback);
      }
      return { slots: merged, reason: rule.reason };
    }
  }
  return {
    slots: [...DEFAULT_SLOT_ORDER],
    reason: "Canonical character reference order",
  };
}

/**
 * Angle-Aware Auto-Reference Casting: selects up to `maxReferences` highest-value visual anchors
 * (previous shot tail-frame + angle-matched character slots + active location + supporting cast + props).
 */
export function castReferencesForShot(input: {
  directionText: string;
  maxReferences: number;
  previousTailFrameId?: string | null;
  previousTailFrameLabel?: string;
  relayOnly?: boolean;
  sceneComposition?: boolean;
  characters: RetrievedCharacter[];
  locations: RetrievedLocation[];
  props: Array<RetrievedWorldEntry & { referenceId?: string | null }>;
}): { references: CastReferenceItem[]; assetIds: string[] } {
  const limit = Math.max(0, Math.min(6, input.maxReferences));
  if (limit === 0) return { references: [], assetIds: [] };

  const picked: CastReferenceItem[] = [];
  const seen = new Set<string>();
  const add = (item: CastReferenceItem) => {
    if (!item.assetId || seen.has(item.assetId) || picked.length >= limit) return;
    seen.add(item.assetId);
    picked.push(item);
  };

  // 1. Visual continuity anchor from previous shot/scene's last frame (highest continuity signal)
  if (input.previousTailFrameId) {
    add({
      assetId: input.previousTailFrameId,
      role: "tail_frame",
      label: input.previousTailFrameLabel ?? "Previous Shot Last Frame",
      reason: "Visual continuity relay (lighting, wardrobe & pose anchor)",
    });
  }

  if (input.relayOnly && picked.length) return { references: picked, assetIds: picked.map((ref) => ref.assetId) };

  const { slots: slotOrder, reason: angleReason } = selectAngleSlotOrder(input.directionText);

  // 2. Lead character angle-matched slots (up to 2 complementary angles when multi-ref supported)
  const lead = input.characters[0];
  if (lead) {
    const slotMap = new Map(lead.slots.map((s) => [s.slot, s.assetId]));
    let addedForLead = 0;
    const leadMax = limit >= 4 && !input.sceneComposition ? 2 : 1;
    for (const slot of slotOrder) {
      const assetId = slotMap.get(slot);
      if (assetId) {
        add({
          assetId,
          role: "character_angle",
          label: `${lead.name} · ${slot}`,
          reason: angleReason,
        });
        addedForLead += 1;
        if (addedForLead >= leadMax) break;
      }
    }
    if (addedForLead === 0 && lead.imageId) {
      add({
        assetId: lead.imageId,
        role: "character_portrait",
        label: `${lead.name} · portrait`,
        reason: "Primary character portrait anchor",
      });
    }
  }

  // 3. Active scene location reference
  for (const loc of input.locations) {
    if (loc.imageId) {
      add({
        assetId: loc.imageId,
        role: "location",
        label: loc.name,
        reason: "Scene location environment & lighting anchor",
      });
    }
  }

  // 4. Supporting cast (1 best slot or portrait per character)
  for (const supporting of input.characters.slice(1)) {
    const slotMap = new Map(supporting.slots.map((s) => [s.slot, s.assetId]));
    const bestSlot = slotOrder.find((s) => slotMap.has(s));
    if (bestSlot && slotMap.get(bestSlot)) {
      add({
        assetId: slotMap.get(bestSlot)!,
        role: "character_angle",
        label: `${supporting.name} · ${bestSlot}`,
        reason: "Supporting cast likeness anchor",
      });
    } else if (supporting.imageId) {
      add({
        assetId: supporting.imageId,
        role: "character_portrait",
        label: `${supporting.name} · portrait`,
        reason: "Supporting cast portrait anchor",
      });
    }
  }

  // 5. Key prop visual reference
  for (const prop of input.props) {
    if (prop.referenceId) {
      add({
        assetId: prop.referenceId,
        role: "prop",
        label: prop.title,
        reason: "Featured prop continuity reference",
      });
    }
  }

  return {
    references: picked,
    assetIds: picked.map((r) => r.assetId),
  };
}
