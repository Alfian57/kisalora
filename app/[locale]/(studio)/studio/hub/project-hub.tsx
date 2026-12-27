"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import type messages from "@/messages/en.json";
import { useBrowseUrl } from "@/app/browse-url";
import type { ProjectHubPageData, ProjectHubView } from "@/modules/universe/hub";
import { FolderDialog, type FolderAction } from "./folder-actions";
import { PortfolioPublishDialog, type PortfolioPublishTarget } from "./portfolio-publish-dialog";
import { ContinueProject, ProjectTile } from "./project-tile";
import type { Entry, Profile } from "../portfolio/portfolio-data";
import { SaveTemplateDialog, type SaveTemplateTarget } from "../save-template-dialog";
import { UniverseCreateDialog } from "../universe-create-dialog";
import type { AvailableTemplates } from "../universe-form";
import styles from "./hub.module.css";

const sorting = ["recent", "last", "byName", "newest"] as const;
type Sort = typeof sorting[number];

type ProjectHubProps = Omit<ProjectHubPageData, "resume"> & {
  resume: ProjectHubPageData["resume"] | null;
  view: ProjectHubView;
  studioCopy: typeof messages.studio;
  portfolioCopy: typeof messages.portfolio;
  portfolio: { profile: Profile | null; entries: Record<string, Entry> };
  templates: AvailableTemplates;
};

export function ProjectHub({ projects, folders, counts, total, resume, nextCursor, view, studioCopy, portfolioCopy, portfolio, templates }: ProjectHubProps) {
  const t = useTranslations("hub");
  const st = useTranslations("studio");
  const { params, push, replace } = useBrowseUrl();
  const query = params.get("q") ?? "";
  const sort = (params.get("sort") as Sort | null) ?? "recent";
  const list = (params.get("layout") ?? "grid") === "list";
  const folderId = params.get("folder");
  const [action, setAction] = useState<FolderAction | null>(null);
  const [saveTemplate, setSaveTemplate] = useState<SaveTemplateTarget | null>(null);
  const [publishTarget, setPublishTarget] = useState<PortfolioPublishTarget | null>(null);
  const [createTemplate, setCreateTemplate] = useState<"blank" | "verdant" | null>(null);
  const [searchText, setSearchText] = useState(query);
  const search = useRef<HTMLInputElement>(null);
  const selected = folders.find((item) => item.id === folderId);
  const active = view === "all" && selected ? null : view;
  const empty = active === "all" && !selected && counts.all === 0;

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

  return (
    <>
      {active === "all" && !selected && (resume || empty) && (
        <ContinueProject
          project={resume ?? undefined}
          onCreateProject={(template) => setCreateTemplate(template ?? "blank")}
        />
      )}
      <header className={styles.heading}>
        <h2>{active ? t(active) : selected?.name}<small>{total}</small></h2>
        <button type="button" aria-haspopup="dialog" className={styles.primary} data-tour="studio-create-project" onClick={() => setCreateTemplate("blank")}>
          <Icon name="plus" size={17} />{st("new")}
        </button>
      </header>
      {!empty && (
        <div className={styles.controls}>
          <label className={styles.search}>
            <Icon name="search" size={17} />
            <input
              ref={search}
              type="search"
              placeholder={t("search")}
              aria-label={t("search")}
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
            />
            {!searchText && <kbd>Ctrl K</kbd>}
          </label>
          <label className={styles.sort}>
            <Icon name="filter" size={15} />
            <select value={sort} aria-label={t("sort")} onChange={(event) => push({ sort: event.target.value }, true)}>
              {sorting.map((item) => <option key={item} value={item}>{t(item)}</option>)}
            </select>
          </label>
          <div className={styles.toggle}>
            {(["grid", "list"] as const).map((key) => (
              <Tooltip key={key} content={t(key)} side="bottom">
                <button
                  type="button"
                  aria-label={t(key)}
                  aria-pressed={list === (key === "list")}
                  onClick={() => push({ layout: key === "grid" ? null : key })}
                >
                  <Icon name={key} size={16} />
                </button>
              </Tooltip>
            ))}
          </div>
        </div>
      )}
      {projects.length ? (
        <div className={styles.gallery} data-list={list}>
          {projects.map((project) => (
            <ProjectTile
              key={project.id}
              project={project}
              move={setAction}
              onSaveTemplate={setSaveTemplate}
              portfolioEntry={portfolio.entries[project.id]}
              portfolioPublic={Boolean(portfolio.profile?.isPublic)}
              onPublishPortfolio={setPublishTarget}
              folder={folders.find((folder) => folder.id === project.folderId)?.name}
            />
          ))}
        </div>
      ) : (
        <div className={styles.empty}>
          <Icon name={query ? "search" : "folder"} size={30} />
          <h3>{query ? t("noResult") : empty ? st("emptyTitle") : t("empty")}</h3>
          {query ? (
            <button type="button" onClick={() => setSearchText("")}>{t("clear")}</button>
          ) : (
            <p>
              {empty
                ? st("description")
                : t(active === "favorites" ? "emptyFavorites" : active === "shared" ? "emptyShared" : active === "archived" ? "emptyArchive" : "emptyFolder")}
            </p>
          )}
        </div>
      )}
      {nextCursor && (
        <div className={styles.pagination}>
          <button type="button" onClick={() => push({ cursor: nextCursor })}>{t("more")}</button>
        </div>
      )}
      {action && <FolderDialog current={action} folders={folders} close={() => setAction(null)} />}
      {saveTemplate && <SaveTemplateDialog key={saveTemplate.id} target={saveTemplate} onClose={() => setSaveTemplate(null)} />}
      {publishTarget && (
        <PortfolioPublishDialog
          key={`${publishTarget.id}:${publishTarget.entry?.published ? "1" : "0"}`}
          target={publishTarget}
          profile={portfolio.profile}
          copy={portfolioCopy}
          onClose={() => setPublishTarget(null)}
        />
      )}
      {createTemplate && (
        <UniverseCreateDialog
          open
          copy={studioCopy}
          folderId={selected?.id}
          templates={templates}
          template={createTemplate === "verdant" ? "verdant" : undefined}
          onClose={() => setCreateTemplate(null)}
        />
      )}
    </>
  );
}
