import type { CameraAnglePreset } from "@/modules/story/camera-angles";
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

const ACCESSORY_CUE_PATTERN = /\b(accessor|weapon|sword|blade|dagger|staff|wand|shield|amulet|pendant|ring|necklace|lantern|bag|satchel|cloak|boots|armor|helmet|glasses|goggles|belt|watch|hat|mask|prop|holding|wield|aksesoris|senjata|pedang|kalung|cincin|lentera|tas|jubah|topi|topeng|kacamata|memegang)\b/i;

/**
 * Consolidated Auto-Reference Casting: selects up to `maxReferences` highest-value visual anchors
 * (previous shot tail-frame + character Master/Accessories sheets or portrait + active location + supporting cast + props).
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

  // 2. Lead character: Master-Sheet-First (1 single image covers Front/Back/Face/Outfit — 50%+ token savings!)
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
