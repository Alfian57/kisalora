import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon, type IconName } from "@/app/studio-icon";
import styles from "./editor.module.css";

export type ContextMenuItem =
  | { kind: "separator"; id: string }
  | {
    kind: "action";
    id: string;
    label: string;
    icon: IconName;
    shortcut?: string;
    disabled?: boolean;
    danger?: boolean;
    onSelect: () => void;
  };

export function ContextMenu({ x, y, items, label, close }: {
  x: number;
  y: number;
  items: readonly ContextMenuItem[];
  label: string;
  close: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
    setPos({ left, top });
    el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [x, y]);

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    const onScroll = () => close();
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onScroll);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [close]);

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    buttons[(index + delta + buttons.length) % buttons.length]?.focus();
  }

  return (
    <div ref={ref} role="menu" aria-label={label} className={styles.contextMenu}
      style={{ left: pos.left, top: pos.top }} onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}>
      {items.map((item) => item.kind === "separator" ? (
        <hr key={item.id} role="separator" />
      ) : (
        <button key={item.id} type="button" role="menuitem" disabled={item.disabled}
          data-danger={item.danger || undefined}
          onClick={() => { close(); item.onSelect(); }}>
          <Icon name={item.icon} size={14} />
          <span>{item.label}</span>
          {item.shortcut && <kbd>{item.shortcut}</kbd>}
        </button>
      ))}
    </div>
  );
}
