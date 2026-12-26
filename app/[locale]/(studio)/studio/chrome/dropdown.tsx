"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Tooltip } from "@/app/studio-tooltip";
import styles from "./studio.module.css";

export function Dropdown({ label, summary, children, align = "start", className }: {
  label: string; summary: ReactNode; children: ReactNode; align?: "start" | "end"; className?: string;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const current = menu.current;
    function dismiss(event: Event) {
      if (current && !current.contains(event.target as Node)) current.open = false;
    }
    function keydown(event: KeyboardEvent) {
      if (current && event.key === "Escape" && !document.querySelector("dialog[open]")) {
        current.open = false;
        current.querySelector("summary")?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", keydown);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", keydown);
    };
  }, [open]);

  return <details className={`${styles.dropdown} ${className ?? ""}`} ref={menu}
    onToggle={(event) => setOpen(event.currentTarget.open)}>
    <Tooltip content={label} side="bottom" disabled={open}>
      <summary aria-label={label}>{summary}</summary>
    </Tooltip>
    <div className={styles.menu} data-align={align} onClick={(event) => {
      if (event.target instanceof Element && event.target.closest("a,button") &&
        !event.target.closest('dialog, button[aria-haspopup="dialog"]') && menu.current) {
        menu.current.open = false;
      }
    }}>{children}</div>
  </details>;
}
