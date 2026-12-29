import { useEffect, useEffectEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { EditorProps, Command } from "./editor-types";
import type { Player } from "./player";
import type { TimelineState } from "./use-timeline";
import { Modal } from "./controls";
import styles from "./editor.module.css";

export function useResume(project: EditorProps, player: Player, mode: EditorProps["mode"], selectedClipId: string | null) {
  const { archived, projectId, storyId } = project;
  useEffect(() => {
    if (archived) return;
    let timer: number;
    let last = -1;
    function save() {
      const { time } = player.snapshot();
      if (time === last) return;
      last = time;
      void fetch(`/api/v1/universes/${projectId}/preferences`, {
        method: "PATCH", keepalive: true, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lastStoryId: storyId, lastMode: mode, selectedClipId, playheadMs: time }),
      }).then((response) => { if (!response.ok) last = -1; }).catch(() => { last = -1; });
    }
    function schedule() {
      const { time, playing } = player.snapshot();
      if (playing && Math.abs(time - last) < 5000) return;
      clearTimeout(timer);
      if (playing) save();
      else timer = window.setTimeout(save, 450);
    }
    const unsubscribe = player.subscribe(schedule);
    schedule();
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      unsubscribe();
      clearTimeout(timer);
    };
  }, [projectId, storyId, mode, selectedClipId, player, archived]);
}

export function useWorkspaceEvents(timeline: TimelineState, player: Player, command: (action: Command) => void) {
  const router = useRouter();
  const intercept = useEffectEvent((event: MouseEvent) => {
    if (timeline.status === "saved" || event.defaultPrevented || event.button || event.ctrlKey || event.shiftKey
      || event.altKey || event.metaKey || !(event.target instanceof Element)) return;
    const link = event.target.closest("a");
    if (!link || link.target || link.download || link.origin !== location.origin || link.pathname.startsWith("/api/")) return;
    event.preventDefault();
    event.stopPropagation();
    if (timeline.status === "conflict" || timeline.status === "recovery") return;
    const href = link.pathname + link.search + link.hash;
    void timeline.flush().then((saved) => {
      if (!saved) return;
      link.closest("dialog")?.close();
      router.push(href);
    });
  });
  const shortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || document.querySelector("dialog[open], [data-guided-tour]")
      || (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="separator"]'))) return;
    const key = event.key.toLowerCase();
    const mod = event.metaKey || event.ctrlKey;
    const blocked = timeline.status === "recovery" || timeline.status === "conflict";
    if (mod && key === "s") { if (!blocked) void timeline.flush(); }
    else if (mod && key === "z") { if (event.shiftKey) timeline.redo?.(); else timeline.undo?.(); }
    else if (mod && key === "y") timeline.redo?.();
    else if (mod && key === "d") command("duplicate");
    else if (mod && key === "c") command("copy");
    else if (mod && key === "x") command("cut");
    else if (mod && key === "v") command("paste");
    else if (mod && key === "a") command("selectAll");
    else if (mod && key === "g") command(event.shiftKey ? "ungroup" : "group");
    else if (mod && (key === "=" || key === "+")) command("zoomIn");
    else if (mod && key === "-") command("zoomOut");
    else if (mod) return;
    else if (event.shiftKey && key === "z") command("fit");
    else if (key === " " && !(event.target instanceof Element && event.target.closest("button, a"))) player.toggle();
    else if (key === "j") command("shuttleBack");
    else if (key === "k") command("shuttleStop");
    else if (key === "l") command("shuttleForward");
    else if (key === "v") command("selectMode");
    else if (key === "b") command("razorMode");
    else if (key === "m") command("addMarker");
    else if (key === "[") command("prevMarker");
    else if (key === "]") command("nextMarker");
    else if (key === "i") command("setLoopIn");
    else if (key === "o") command("setLoopOut");
    else if (key === "d") command("toggleDisable");
    else if (key === "arrowleft") player.step(-1);
    else if (key === "arrowright") player.step(1);
    else if (key === "home") player.seek(0);
    else if (key === "end") player.seek(player.duration);
    else if (key === "s") command("split");
    else if (key === "q") command("trimLeft");
    else if (key === "w") command("trimRight");
    else if (key === "=" || key === "+") command("zoomIn");
    else if (key === "-") command("zoomOut");
    else if (key === "escape") command("clearSelection");
    else if (key === "delete" || key === "backspace") command(event.shiftKey ? "ripple" : "delete");
    else return;
    event.preventDefault();
  });
  useEffect(() => {
    const key = (event: KeyboardEvent) => shortcut(event);
    const click = (event: MouseEvent) => intercept(event);
    document.addEventListener("keydown", key);
    document.addEventListener("click", click, true);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("click", click, true);
    };
  }, []);
}

export function Shortcuts({ close }: { close: () => void }) {
  const t = useTranslations("editor");
  const bindings = [
    ["play", "␣"], ["shuttleKeys", "J / K / L"],
    ["previous", "←"], ["next", "→"], ["first", "Home"], ["last", "End"],
    ["selectTool", "V"], ["razorTool", "B"],
    ["split", "S"], ["trimLeft", "Q"], ["trimRight", "W"],
    ["addMarker", "M"], ["jumpMarkers", "[ / ]"],
    ["loopRangeKeys", "I / O"], ["disableClip", "D"],
    ["groupClips", "Ctrl / ⌘ G"], ["ungroupClips", "Ctrl / ⌘ Shift G"],
    ["copy", "Ctrl / ⌘ C"], ["cut", "Ctrl / ⌘ X"], ["paste", "Ctrl / ⌘ V"],
    ["duplicate", "Ctrl / ⌘ D"], ["selectAll", "Ctrl / ⌘ A"],
    ["delete", "Del"], ["ripple", "Shift Del"],
    ["zoomIn", "+ / Ctrl Scroll"], ["zoomOut", "- / Ctrl Scroll"], ["fit", "Shift Z"],
    ["undo", "Ctrl / ⌘ Z"], ["redo", "Ctrl / ⌘ Shift Z"], ["save", "Ctrl / ⌘ S"],
  ] as const;
  return <Modal title={t("shortcuts")} close={close}>
    {bindings.map(([key, value]) => <div key={key} className={styles.row}>{t(key)}<kbd>{value}</kbd></div>)}
  </Modal>;
}
