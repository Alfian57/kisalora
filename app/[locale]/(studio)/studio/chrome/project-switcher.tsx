"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useLocalBrowseSearch } from "@/app/browse-url";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { StudioHubEmpty } from "../hub/studio-hub-ui";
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
  const { query: filter, onSearch } = useLocalBrowseSearch(type === "project" ? "projectQ" : "episodeQ");
  const [open, setOpen] = useState(false);
  const t = useTranslations("hub");
  const project = type === "project";
  const title = project ? t("choose") : t("chooseEpisode");
  const search = project ? t("search") : t("searchEpisode");
  const closeMenu = useCallback(() => { onSearch(""); setOpen(false); }, [onSearch]);
  const list = items.filter((item) => `${item.name} ${item.caption ?? ""}`.toLowerCase().includes(filter.trim().toLowerCase()));

  useEffect(() => {
    if (!project || !open) return;
    function dismiss(event: PointerEvent) {
      if (anchor.current && !anchor.current.contains(event.target as Node)) closeMenu();
    }
    function dismissOnFocus(event: FocusEvent) {
      if (anchor.current && !anchor.current.contains(event.target as Node)) closeMenu();
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      closeMenu();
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
  }, [closeMenu, open, project]);

  useEffect(() => {
    if (project && open) searchInput.current?.focus();
  }, [open, project]);

  if (project) return <div className={styles.projectMenuAnchor} ref={anchor} data-tour="project-switcher">
    <Tooltip content={`${title} · ${current.name}`} side="bottom" disabled={open}>
      <button ref={trigger} type="button" aria-label={`${title} · ${current.name}`} aria-haspopup="dialog"
        aria-expanded={open} aria-controls={open ? "project-switch-menu" : undefined} className={styles.switcher} data-type={type}
        onClick={() => {
          if (open) closeMenu();
          else setOpen(true);
        }}>
        <Icon name="folder" size={16} /><span>{current.name}</span>
        <Icon name="chevronDown" size={14} />
      </button>
    </Tooltip>
    {open && <div id="project-switch-menu" className={styles.projectDropdown} role="dialog" aria-label={title}>
      <header><h2>{title}</h2>
        <Tooltip content={t("close")} side="bottom">
          <button type="button" onClick={() => { closeMenu(); trigger.current?.focus(); }} aria-label={t("close")}><Icon name="close" /></button>
        </Tooltip>
      </header>
      <label className={styles.projectSearch}><Icon name="search" />
        <BrowseSearchInput ref={searchInput} label={search} placeholder={search} query={filter} onSearch={onSearch} />
      </label>
      <div className={styles.switchList}>
        {list.map((item) => <Link key={item.id} href={item.path} aria-current={item.id === current.id ? "page" : undefined}
          onClick={closeMenu} prefetch={false}>
          <Icon name="folder" />
          <span>{item.name}{item.caption && <small>{item.caption}</small>}</span>
          {item.id === current.id && <Icon name="check" />}
        </Link>)}
        {!list.length && <StudioHubEmpty embedded headingLevel={3} icon="search" title={t("noResult")} />}
      </div>
      {action && <Link className={styles.new} href={action.href} onClick={closeMenu}>
        <Icon name="plus" />{action.label}
      </Link>}
    </div>}
  </div>;

  return <>
    <Tooltip content={`${title} · ${current.name}`} side="bottom">
      <button type="button" aria-label={`${title} · ${current.name}`} aria-haspopup="dialog"
        ref={trigger} className={styles.switcher} data-type={type} onClick={() => { setOpen(true); dialog.current?.showModal(); }}>
        <Icon name="film" size={16} /><span>{current.name}</span>
        <Icon name="chevronDown" size={14} />
      </button>
    </Tooltip>
    <WorkspaceDialog ref={dialog} className={styles.switchDialog} title={title} onClose={() => { closeMenu(); trigger.current?.focus(); }}
      headerAction={<Tooltip content={t("close")} side="bottom"><button type="button" onClick={() => dialog.current?.close()} aria-label={t("close")}><Icon name="close" /></button></Tooltip>}>
      <label><Icon name="search" />
        {open && <BrowseSearchInput autoFocus label={search} placeholder={search} query={filter} onSearch={onSearch} />}
      </label>
      <div className={styles.switchList}>
        {list.map((item) => <Link key={item.id} href={item.path} aria-current={item.id === current.id ? "page" : undefined}
          onClick={() => dialog.current?.close()} prefetch={false}>
          <Icon name="film" />
          <span>{item.name}{item.caption && <small>{item.caption}</small>}</span>
          {item.id === current.id && <Icon name="check" />}
        </Link>)}
        {!list.length && <StudioHubEmpty embedded headingLevel={3} icon="search" title={t("noResult")} />}
      </div>
      {action && <Link className={styles.new} href={action.href} onClick={() => dialog.current?.close()}>
        <Icon name="plus" />{action.label}
      </Link>}
    </WorkspaceDialog>
  </>;
}
