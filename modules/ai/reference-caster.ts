import { CAMERA_ANGLE_MAP, type CameraAnglePreset } from "@/modules/story/camera-angles";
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
  "masterSheet",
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
  "accessoriesSheet",
] as const;

const ACCESSORY_CUE_PATTERN = /\b(accessor|weapon|sword|blade|dagger|staff|wand|shield|amulet|pendant|ring|necklace|lantern|bag|satchel|cloak|boots|armor|helmet|glasses|goggles|belt|watch|hat|mask|prop|holding|wield|aksesoris|senjata|pedang|kalung|cincin|lentera|tas|jubah|topi|topeng|kacamata|memegang)\b/i;

export function selectAngleSlotOrder(
  directionText: string,
  explicitCameraAngle?: CameraAnglePreset | null,
): {
  slots: string[];
  reason: string;
} {
  if (explicitCameraAngle) {
    const meta = CAMERA_ANGLE_MAP.get(explicitCameraAngle);
    if (meta) {
      const merged: string[] = [meta.preferredTurnaroundSlot];
      for (const fallback of DEFAULT_SLOT_ORDER) {
        if (!merged.includes(fallback)) merged.push(fallback);
      }
      return {
        slots: merged,
        reason: `Structured camera angle (${meta.labelEn}) prioritized ${meta.preferredTurnaroundSlot} sheet`,
      };
    }
  }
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
  explicitCameraAngle?: CameraAnglePreset | null;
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

  const { slots: slotOrder, reason: angleReason } = selectAngleSlotOrder(
    input.directionText,
    input.explicitCameraAngle,
  );

  // 2. Lead character: Master-Sheet-First (1 single image covers Front/Back/Sides/Face/Outfit — 50%+ token savings!)
  const wantsAccessories =
    ACCESSORY_CUE_PATTERN.test(input.directionText)
    || input.props.length > 0;
  const castCharacter = (ch: RetrievedCharacter, isLead: boolean) => {
    const slotMap = new Map(ch.slots.map((s) => [s.slot, s.assetId]));
    const masterId = slotMap.get("masterSheet");
    const accessoriesId = slotMap.get("accessoriesSheet");
    if (masterId) {
      add({
        assetId: masterId,
        role: "character_angle",
        label: `${ch.name} · masterSheet`,
        reason: isLead
          ? "Consolidated Master Character Sheet (1 image covers all angles & face detail)"
          : "Supporting cast Master Character Sheet (1 image)",
      });
      if (isLead && wantsAccessories && accessoriesId && limit >= 3) {
        add({
          assetId: accessoriesId,
          role: "character_angle",
          label: `${ch.name} · accessoriesSheet`,
          reason: "Consolidated Accessories Sheet matched shot prop/detail cues",
        });
      }
      return;
    }

    // Legacy fallback for characters without a Master Sheet: cap to 1 best angle slot to save vision tokens
    const bestSlot = slotOrder.find((s) => s !== "masterSheet" && s !== "accessoriesSheet" && slotMap.has(s));
    if (bestSlot && slotMap.get(bestSlot)) {
      add({
        assetId: slotMap.get(bestSlot)!,
        role: "character_angle",
        label: `${ch.name} · ${bestSlot}`,
        reason: isLead ? angleReason : "Supporting cast likeness anchor",
      });
    } else if (ch.imageId) {
      add({
        assetId: ch.imageId,
        role: "character_portrait",
        label: `${ch.name} · portrait`,
        reason: isLead ? "Primary character portrait anchor" : "Supporting cast portrait anchor",
      });
    }
    if (isLead && wantsAccessories && accessoriesId && limit >= 3) {
      add({
        assetId: accessoriesId,
        role: "character_angle",
        label: `${ch.name} · accessoriesSheet`,
        reason: "Consolidated Accessories Sheet matched shot prop/detail cues",
      });
    }
  };

  const lead = input.characters[0];
  if (lead) {
    castCharacter(lead, true);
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

  // 4. Supporting cast (1 single Master Sheet or best portrait per character)
  for (const supporting of input.characters.slice(1)) {
    castCharacter(supporting, false);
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
