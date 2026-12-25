import type { useTranslations } from "next-intl";
import { isTextTrack, isTitleTrack, type Clip, type Track } from "@/modules/timeline/composition";
import type { ContextMenuItem } from "./context-menu";
import type { Command } from "./editor-types";

type Translator = ReturnType<typeof useTranslations<"editor">>;

export function buildClipMenu({
  t, clip, isVideo, selectedCount, canEdit, locked, hasClipboard, command,
}: {
  t: Translator;
  clip: Clip;
  isVideo: boolean;
  selectedCount: number;
  canEdit: boolean;
  locked: boolean;
  hasClipboard: boolean;
  command: (action: Command) => void;
}): ContextMenuItem[] {
  const disabled = !canEdit || locked;
  const multi = selectedCount > 1;
  return [
    { kind: "action", id: "split", label: t("split"), icon: "scissors", shortcut: "S", disabled: disabled || multi, onSelect: () => command("split") },
    { kind: "action", id: "trimLeft", label: t("trimLeft"), icon: "trimLeft", shortcut: "Q", disabled: disabled || multi, onSelect: () => command("trimLeft") },
    { kind: "action", id: "trimRight", label: t("trimRight"), icon: "trimRight", shortcut: "W", disabled: disabled || multi, onSelect: () => command("trimRight") },
    { kind: "separator", id: "sep-edit" },
    { kind: "action", id: "copy", label: t("copy"), icon: "copy", shortcut: "Ctrl+C", disabled: !canEdit, onSelect: () => command("copy") },
    { kind: "action", id: "cut", label: t("cut"), icon: "scissors", shortcut: "Ctrl+X", disabled, onSelect: () => command("cut") },
    { kind: "action", id: "paste", label: t("pasteHere"), icon: "paste", shortcut: "Ctrl+V", disabled: !canEdit || !hasClipboard, onSelect: () => command("paste") },
    { kind: "action", id: "duplicate", label: t("duplicate"), icon: "copy", shortcut: "Ctrl+D", disabled, onSelect: () => command("duplicate") },
    { kind: "action", id: "toggleDisable", label: t(clip.disabled ? "enableClip" : "disableClip"), icon: clip.disabled ? "eye" : "eyeOff", shortcut: "D", disabled, onSelect: () => command("toggleDisable") },
    ...(multi ? [{
      kind: "action" as const, id: "group", label: t("groupClips"), icon: "group" as const, shortcut: "Ctrl+G", disabled, onSelect: () => command("group"),
    }] : []),
    ...(clip.groupId ? [{
      kind: "action" as const, id: "ungroup", label: t("ungroupClips"), icon: "ungroup" as const, shortcut: "Ctrl+Shift+G", disabled, onSelect: () => command("ungroup"),
    }] : []),
    ...(clip.trackId.startsWith("V") || isTitleTrack(clip.trackId) ? [
      { kind: "separator" as const, id: "sep-transform" },
      ...(clip.trackId.startsWith("V") && isVideo ? [
        {
          kind: "action" as const, id: "freezeFrame", label: t("freezeFrame"), icon: "freeze" as const,
          disabled: disabled || multi, onSelect: () => command("freezeFrame"),
        },
        {
          kind: "action" as const, id: "reverse", label: t("reverseClip"), icon: "reverse" as const,
          disabled: disabled || multi, onSelect: () => command("reverse"),
        },
        {
          kind: "action" as const, id: "extractAudio", label: t("extractAudio"), icon: "audio" as const,
          disabled: disabled || multi, onSelect: () => command("extractAudio"),
        },
      ] : []),
      { kind: "action" as const, id: "resetTransform", label: t("resetTransform"), icon: "refresh" as const, disabled: disabled || multi, onSelect: () => command("resetTransform") },
    ] : []),
    { kind: "separator", id: "sep-delete" },
    { kind: "action", id: "ripple", label: t("ripple"), icon: "ripple", shortcut: "Shift+Del", disabled, danger: true, onSelect: () => command("ripple") },
    { kind: "action", id: "delete", label: t("delete"), icon: "trash", shortcut: "Del", disabled, danger: true, onSelect: () => command("delete") },
  ];
}

export function buildTrackMenu({
  t, track, canEdit, hasClipboard, command, addTitle, caption, patchTrack,
}: {
  t: Translator;
  track: Track;
  canEdit: boolean;
  hasClipboard: boolean;
  command: (action: Command) => void;
  addTitle: () => void;
  caption: () => void;
  patchTrack: (track: Track, values: Partial<Track>) => void;
}): ContextMenuItem[] {
  return [
    { kind: "action", id: "paste", label: t("pasteHere"), icon: "paste", shortcut: "Ctrl+V", disabled: !canEdit || !hasClipboard, onSelect: () => command("paste") },
    { kind: "action", id: "marker", label: t("addMarker"), icon: "marker", shortcut: "M", disabled: !canEdit, onSelect: () => command("addMarker") },
    { kind: "action", id: "title", label: t("addTitle"), icon: "text", disabled: !canEdit, onSelect: addTitle },
    { kind: "action", id: "caption", label: t("addCaption"), icon: "captions", disabled: !canEdit, onSelect: caption },
    { kind: "separator", id: "sep-track" },
    { kind: "action", id: "lock", label: t(track.locked ? "unlock" : "lock", { track: track.id }), icon: track.locked ? "unlock" : "lock", disabled: !canEdit, onSelect: () => patchTrack(track, { locked: !track.locked }) },
    ...(!track.id.startsWith("A") ? [{
      kind: "action" as const, id: "hide", label: t(track.hidden ? "show" : "hide", { track: track.id }),
      icon: (track.hidden ? "eye" : "eyeOff") as "eye" | "eyeOff", disabled: !canEdit,
      onSelect: () => patchTrack(track, { hidden: !track.hidden }),
    }] : []),
    ...(!isTextTrack(track.id) ? [{
      kind: "action" as const, id: "mute", label: t(track.muted ? "unmute" : "mute", { track: track.id }),
      icon: (track.muted ? "volume" : "volumeOff") as "volume" | "volumeOff", disabled: !canEdit,
      onSelect: () => patchTrack(track, { muted: !track.muted }),
    }] : []),
  ];
}
