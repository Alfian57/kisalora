"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { Icon } from "@/app/studio-icon";
import type messages from "@/messages/en.json";
import { useBrowseUrl } from "@/app/browse-url";
import type { ProjectHubPageData, ProjectHubView } from "@/modules/universe/hub";
import { Dropdown } from "../chrome/dropdown";
import { useStudioAccount, useStudioSidebar } from "../chrome/studio-root";
import { FolderDialog, type FolderAction, usePreferences } from "./folder-actions";
import { ContinueProject, ProjectTile } from "./project-tile";
import { SaveTemplateDialog, type SaveTemplateTarget } from "../save-template-dialog";
import { UniverseCreateDialog } from "../universe-create-dialog";
import type { AvailableTemplates } from "../universe-form";
import styles from "./hub.module.css";

const tabs = {
  all: "grid", favorites: "star", shared: "users", archived: "archive",
} as const;
const tabKeys = Object.keys(tabs) as (keyof typeof tabs)[];
const sorting = ["recent", "last", "byName", "newest"] as const;
type Sort = typeof sorting[number];

function Usage() {
  const account = useStudioAccount();
  const locale = useLocale();
  const t = useTranslations("hub");
  if (account.restricted) return null;
  const storage = (value: number) => new Intl.NumberFormat(locale, {
    style: "unit", unit: value >= 1e9 ? "gigabyte" : "megabyte", maximumFractionDigits: 1,
  }).format(value >= 1e9 ? value / 1e9 : value / 1e6);
  return <Link href={`/${locale}/studio/billing`} className={styles.usage}>
    <span><Icon name="drive" size={16} />{t("storage")} <strong>{account.plan}</strong></span>
    <progress max={account.storageLimit} value={account.storage} aria-label={t("storage")} />
    <small>{storage(account.storage)} / {storage(account.storageLimit)}</small>
    <small>{t("usage", { used: account.projects, limit: account.projectLimit })}</small>
  </Link>;
}

type ProjectHubProps = Omit<ProjectHubPageData, "resume"> & {
  resume: ProjectHubPageData["resume"] | null;
  view: ProjectHubView;
  studioCopy: typeof messages.studio;
  templates: AvailableTemplates;
};

export function ProjectHub({ projects, folders, counts, total, resume, nextCursor, view, studioCopy, templates }: ProjectHubProps) {
  const locale = useLocale();
  const t = useTranslations("hub");
  const st = useTranslations("studio");
  const { collapsed } = useStudioSidebar();
  const { params, push, replace } = useBrowseUrl();
  const query = params.get("q") ?? "";
  const sort = (params.get("sort") as Sort | null) ?? "recent";
  const list = (params.get("layout") ?? "grid") === "list";
  const folderId = params.get("folder");
  const [action, setAction] = useState<FolderAction | null>(null);
  const [saveTemplate, setSaveTemplate] = useState<SaveTemplateTarget | null>(null);
  const [dragTarget, setDragTarget] = useState("");
  const [createTemplate, setCreateTemplate] = useState<"blank" | "verdant" | null>(null);
  const [searchText, setSearchText] = useState(query);
  const search = useRef<HTMLInputElement>(null);
  const { save } = usePreferences();
  const selected = folders.find((item) => item.id === folderId);
  const active = view === "all" && selected ? null : view;
  const empty = active === "all" && !selected && counts.all === 0;

  function categoryHref(target: keyof typeof tabs, selectedFolder?: string) {
    const browse = new URLSearchParams();
    const term = searchText.trim();
    if (term) browse.set("q", term);
    const currentSort = params.get("sort");
    if (currentSort) browse.set("sort", currentSort);
    const currentLayout = params.get("layout");
    if (currentLayout) browse.set("layout", currentLayout);
    if (selectedFolder) browse.set("folder", selectedFolder);
    const base = `/${locale}/studio${target === "all" ? "" : `/${target}`}`;
    const queryString = browse.toString();
    return queryString ? `${base}?${queryString}` : base;
  }

  function dropProps(folderId: string) {
    return {
      "data-dragging": dragTarget === folderId,
      onDragOver(event: DragEvent) {
        if (!event.dataTransfer.types.includes("application/x-kisalora-project")) return;
        event.preventDefault();
        setDragTarget(folderId);
      },
      onDragLeave() { setDragTarget(""); },
      onDrop(event: DragEvent) {
        event.preventDefault();
        setDragTarget("");
        const id = event.dataTransfer.getData("application/x-kisalora-project");
        if (projects.some((item) => item.id === id)) void save(id, { folderId: folderId === "all" ? null : folderId });
      },
    };
  }

  useEffect(() => {
    const value = searchText.trim();
    if (value === query) return;
    const timer = window.setTimeout(() => replace({ q: value || null }, true), 300);
    return () => window.clearTimeout(timer);
  }, [query, replace, searchText]);

  useEffect(() => {
    function find(event: KeyboardEvent) {
      if (event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey) && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        search.current?.focus();
      }
    }
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, []);

  return <div className={styles.hub} data-sidebar-collapsed={collapsed}>
    <aside id="project-hub-sidebar" className={styles.sidebar}>
      <nav aria-label={st("navigation")}>
        {tabKeys.map((key) => <Link key={key} href={categoryHref(key)} aria-current={active === key ? "page" : undefined}
          aria-label={t(key)} title={t(key)} {...(key === "all" ? dropProps("all") : {})}>
          <Icon name={tabs[key]} size={17} /><span>{t(key)}</span><small>{counts[key]}</small>
        </Link>)}
        <Link href={`/${locale}/studio/templates`} aria-label={t("templates")} title={t("templates")}>
          <Icon name="copy" size={17} /><span>{t("templates")}</span>
          <small>{templates.personal.length + templates.global.length + 2}</small>
        </Link>
      </nav>
      <section className={styles.folders} aria-label={t("folders")}>
        <header>
          <span title={t("privateFolders")}>{t("folders")}</span>
          <button type="button" title={t("createFolder")} aria-label={t("createFolder")} onClick={() => setAction({ action: "createFolder" })}>
            <Icon name="folderPlus" size={17} />
          </button>
        </header>
        {folders.map((folder) => <div key={folder.id} className={styles.folderRow} {...dropProps(folder.id)}>
          <Link href={categoryHref("all", folder.id)} aria-label={folder.name} title={folder.name}
            aria-current={selected?.id === folder.id ? "page" : undefined}>
            <Icon name="folder" size={16} /><span>{folder.name}</span></Link>
          <Dropdown label={t("folderOptions", { name: folder.name })} align="end" summary={<Icon name="more" size={16} />}>
            <button type="button" onClick={() => setAction({ action: "renameFolder", folder })}><Icon name="edit" />{t("renameFolder")}</button>
            <button type="button" onClick={() => setAction({ action: "deleteFolder", folder })}><Icon name="trash" />{t("deleteFolder")}</button>
          </Dropdown>
        </div>)}
      </section>
      <Usage />
    </aside>
    <section className={styles.main}>
      {active === "all" && !selected && (resume || empty) && <ContinueProject project={resume ?? undefined}
        onCreateProject={(template) => setCreateTemplate(template ?? "blank")} />}
      <header className={styles.heading}>
        <h2>{active ? t(active) : selected?.name}<small>{total}</small></h2>
        <button type="button" aria-haspopup="dialog" className={styles.primary} onClick={() => setCreateTemplate("blank")}>
          <Icon name="plus" size={17} />{st("new")}
        </button>
      </header>
      {!empty && <div className={styles.controls}>
        <label className={styles.search}>
          <Icon name="search" size={17} />
          <input ref={search} type="search" placeholder={t("search")} aria-label={t("search")}
            value={searchText} onChange={(event) => setSearchText(event.target.value)} />
          {!searchText && <kbd>Ctrl K</kbd>}
        </label>
        <label className={styles.sort}>
          <Icon name="filter" size={15} />
          <select value={sort} aria-label={t("sort")} onChange={(event) => push({ sort: event.target.value }, true)}>
            {sorting.map((item) => <option key={item} value={item}>{t(item)}</option>)}
          </select>
        </label>
        <div className={styles.toggle}>
          {(["grid", "list"] as const).map((key) => <button key={key} type="button" aria-label={t(key)} title={t(key)}
            aria-pressed={list === (key === "list")} onClick={() => push({ layout: key === "grid" ? null : key })}><Icon name={key} size={16} /></button>)}
        </div>
      </div>}
      {projects.length ? <div className={styles.gallery} data-list={list}>
          {projects.map((project) => <ProjectTile key={project.id} project={project} move={setAction}
          onSaveTemplate={setSaveTemplate}
          folder={folders.find((folder) => folder.id === project.folderId)?.name} />)}
      </div> : <div className={styles.empty}>
        <Icon name={query ? "search" : "folder"} size={30} /><h3>{query ? t("noResult") : empty ? st("emptyTitle") : t("empty")}</h3>
        {query ? <button type="button" onClick={() => setSearchText("")}>{t("clear")}</button> : <p>{empty ? st("description")
          : t(active === "favorites" ? "emptyFavorites" : active === "shared" ? "emptyShared" : active === "archived" ? "emptyArchive"
            : "emptyFolder")}</p>}
      </div>}
      {nextCursor && <div className={styles.pagination}><button type="button" onClick={() => push({ cursor: nextCursor })}>{t("more")}</button></div>}
    </section>
    {action && <FolderDialog current={action} folders={folders} close={() => setAction(null)} />}
    {saveTemplate && <SaveTemplateDialog key={saveTemplate.id} target={saveTemplate} onClose={() => setSaveTemplate(null)} />}
    {createTemplate && <UniverseCreateDialog open copy={studioCopy} folderId={selected?.id} templates={templates}
      template={createTemplate === "verdant" ? "verdant" : undefined} onClose={() => setCreateTemplate(null)} />}
  </div>;
}
