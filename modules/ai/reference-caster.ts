import type { CameraAnglePreset } from "@/modules/story/camera-angles";
import type { RetrievedCharacter, RetrievedLocation, RetrievedWorldEntry } from "./rag";

export type CastReferenceRole =
  | "keyframe"
  | "tail_frame"
  | "character_face"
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
 * with anti-spoiler awareness:
 * - Prioritizes `faceOnly` ref for close-up/medium shots and when active State Variants exclude spoiler accessories
 * - Uses variant-specific `masterSheetAssetId` when matched by story/scene position
 * - NEVER attaches raw consolidated `accessoriesSheet` if excluded accessories exist; uses sliced item refs instead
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

  // 2. Lead character: Spoiler-safe State Variant & Face-Only / Master Sheet selection
  const wantsAccessories =
    ACCESSORY_CUE_PATTERN.test(input.directionText)
    || input.props.length > 0;
  const isCloseAngle =
    input.explicitCameraAngle === "close_up"
    || input.explicitCameraAngle === "medium_close_up"
    || input.explicitCameraAngle === "extreme_close_up"
    || /\b(?:close[- ]?up|portrait|face|eyes|expression|wajah|mata)\b/i.test(input.directionText);

  const castCharacter = (ch: RetrievedCharacter, isLead: boolean) => {
    const slotMap = new Map(ch.slots.map((s) => [s.slot, s.assetId]));
    const faceOnlyId = slotMap.get("faceOnly");
    const variantMasterId = typeof ch.profile._activeVariantMasterSheetId === "string"
      ? ch.profile._activeVariantMasterSheetId
      : undefined;
    const masterId = variantMasterId ?? slotMap.get("masterSheet");
    const accessoriesId = slotMap.get("accessoriesSheet");
    const excludedAccessories = Array.isArray(ch.profile._excludedAccessories)
      ? ch.profile._excludedAccessories
          .filter((v): v is string => typeof v === "string")
          .map((v) => v.trim().toLowerCase())
      : [];
    const hasExclusions = excludedAccessories.length > 0;
    const accessorySlices = Array.isArray(ch.profile.accessorySlices)
      ? (ch.profile.accessorySlices as Array<{ label?: string; assetId?: string }>)
      : [];

    // Prefer faceOnly on close-ups or when spoiler exclusions exist without a clean variant master sheet
    if (faceOnlyId && (isCloseAngle || (hasExclusions && !variantMasterId))) {
      add({
        assetId: faceOnlyId,
        role: "character_face",
        label: `${ch.name} · faceOnly`,
        reason: hasExclusions
          ? "Spoiler-free Face-Only portrait (above neckline; zero chest/artifact leakage)"
          : "High-resolution Face-Only identity lock for close framing",
      });
    }

    if (masterId) {
      add({
        assetId: masterId,
        role: "character_angle",
        label: variantMasterId ? `${ch.name} · variantSheet` : `${ch.name} · masterSheet`,
        reason: variantMasterId
          ? "Active scene State-Variant Master Sheet (spoiler-safe costume/props)"
          : isLead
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

    // Also include faceOnly as a secondary face lock when slots allow
    if (isLead && faceOnlyId && !seen.has(faceOnlyId) && limit >= 3) {
      add({
        assetId: faceOnlyId,
        role: "character_face",
        label: `${ch.name} · faceOnly`,
        reason: "Clean above-neckline Face-Only identity anchor",
      });
    }

    if (isLead && wantsAccessories && limit >= 3) {
      if (hasExclusions) {
        // Anti-spoiler gate: NEVER attach raw consolidated accessoriesSheet when items are excluded!
        // Attach only individual sliced accessory items that are NOT excluded.
        for (const slice of accessorySlices) {
          if (!slice.assetId || !slice.label) continue;
          const low = slice.label.trim().toLowerCase();
          if (excludedAccessories.some((ex) => low.includes(ex) || ex.includes(low))) continue;
          add({
            assetId: slice.assetId,
            role: "prop",
            label: `${ch.name} · ${slice.label}`,
            reason: "Spoiler-filtered individual accessory slice",
          });
          break;
        }
      } else if (accessoriesId) {
        add({
          assetId: accessoriesId,
          role: "character_angle",
          label: `${ch.name} · accessoriesSheet`,
          reason: "Consolidated Accessories Sheet matched shot prop/detail cues",
        });
      }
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
