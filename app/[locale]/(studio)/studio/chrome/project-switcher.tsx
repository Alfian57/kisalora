"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import styles from "./project-workspace.module.css";

type Destination = { id: string; name: string; path: string; caption?: string };

export function ProjectSwitcher({ type, current, items, action }: {
  type: "project" | "episode";
  current: Pick<Destination, "id" | "name">;
  items: Destination[];
  action?: { label: string; href: string };
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState(false);
  const t = useTranslations("hub");
  const project = type === "project";
  const title = project ? t("choose") : t("chooseEpisode");
  const search = project ? t("search") : t("searchEpisode");
  const list = items.filter((item) => `${item.name} ${item.caption ?? ""}`.toLowerCase().includes(filter.trim().toLowerCase()));

  useEffect(() => {
    if (!project || !open) return;
    function dismiss(event: PointerEvent) {
      if (anchor.current && !anchor.current.contains(event.target as Node)) setOpen(false);
    }
    function dismissOnFocus(event: FocusEvent) {
      if (anchor.current && !anchor.current.contains(event.target as Node)) setOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismissOnFocus);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismissOnFocus);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open, project]);

  useEffect(() => {
    if (project && open) searchInput.current?.focus();
  }, [open, project]);

  if (project) return <div className={styles.projectMenuAnchor} ref={anchor} data-tour="project-switcher">
    <Tooltip content={`${title} · ${current.name}`} side="bottom" disabled={open}>
      <button ref={trigger} type="button" aria-label={`${title} · ${current.name}`} aria-haspopup="dialog"
        aria-expanded={open} aria-controls={open ? "project-switch-menu" : undefined} className={styles.switcher} data-type={type}
        onClick={() => { setFilter(""); setOpen((value) => !value); }}>
        <Icon name="folder" size={16} /><span>{current.name}</span>
        <Icon name="chevronDown" size={14} />
      </button>
    </Tooltip>
    {open && <div id="project-switch-menu" className={styles.projectDropdown} role="dialog" aria-label={title}>
      <header><h2>{title}</h2>
        <Tooltip content={t("close")} side="bottom">
          <button type="button" onClick={() => { setOpen(false); trigger.current?.focus(); }} aria-label={t("close")}><Icon name="close" /></button>
        </Tooltip>
      </header>
      <label className={styles.projectSearch}><Icon name="search" />
        <input ref={searchInput} aria-label={search} placeholder={search} value={filter} onChange={(event) => setFilter(event.target.value)} />
      </label>
      <div className={styles.switchList}>
        {list.map((item) => <Link key={item.id} href={item.path} aria-current={item.id === current.id ? "page" : undefined}
          onClick={() => setOpen(false)} prefetch={false}>
          <Icon name="folder" />
          <span>{item.name}{item.caption && <small>{item.caption}</small>}</span>
          {item.id === current.id && <Icon name="check" />}
        </Link>)}
        {!list.length && <p>{t("noResult")}</p>}
      </div>
      {action && <Link className={styles.new} href={action.href} onClick={() => setOpen(false)}>
        <Icon name="plus" />{action.label}
      </Link>}
    </div>}
  </div>;

  return <>
    <Tooltip content={`${title} · ${current.name}`} side="bottom">
      <button type="button" aria-label={`${title} · ${current.name}`} aria-haspopup="dialog"
        ref={trigger} className={styles.switcher} data-type={type} onClick={() => { setFilter(""); dialog.current?.showModal(); }}>
        <Icon name="film" size={16} /><span>{current.name}</span>
        <Icon name="chevronDown" size={14} />
      </button>
    </Tooltip>
    <WorkspaceDialog ref={dialog} className={styles.switchDialog} title={title} onClose={() => trigger.current?.focus()}
      headerAction={<Tooltip content={t("close")} side="bottom"><button type="button" onClick={() => dialog.current?.close()} aria-label={t("close")}><Icon name="close" /></button></Tooltip>}>
      <label><Icon name="search" />
        <input autoFocus aria-label={search} placeholder={search} value={filter} onChange={(event) => setFilter(event.target.value)} />
      </label>
      <div className={styles.switchList}>
        {list.map((item) => <Link key={item.id} href={item.path} aria-current={item.id === current.id ? "page" : undefined}
          onClick={() => dialog.current?.close()} prefetch={false}>
          <Icon name="film" />
          <span>{item.name}{item.caption && <small>{item.caption}</small>}</span>
          {item.id === current.id && <Icon name="check" />}
        </Link>)}
        {!list.length && <p>{t("noResult")}</p>}
      </div>
      {action && <Link className={styles.new} href={action.href} onClick={() => dialog.current?.close()}>
        <Icon name="plus" />{action.label}
      </Link>}
    </WorkspaceDialog>
  </>;
}
