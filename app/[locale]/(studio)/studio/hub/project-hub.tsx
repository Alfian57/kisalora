"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { StudioHubEmpty } from "./studio-hub-ui";
import { BrowseGallery } from "@/app/browse-gallery";
import { BrowseLayoutToggle } from "@/app/browse-layout-toggle";
import type messages from "@/messages/en.json";
import { BrowseSearchInput } from "@/app/browse-search-input";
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

type CreateDialogRequest =
  | { kind: "blank" }
  | { kind: "verdant" }
  | { kind: "template"; templateId: string };

type ProjectHubProps = Omit<ProjectHubPageData, "resume"> & {
  resume: ProjectHubPageData["resume"] | null;
  view: ProjectHubView;
  studioCopy: typeof messages.studio;
  portfolioCopy: typeof messages.portfolio;
  portfolio: { profile: Profile | null; entries: Record<string, Entry> };
  templates: AvailableTemplates;
};

export function ProjectHub({ projects, folders, counts, total, page, totalPages, limit, resume, view, studioCopy, portfolioCopy, portfolio, templates }: ProjectHubProps) {
  const t = useTranslations("hub");
  const st = useTranslations("studio");
  const { params, push, replace, replaceLocal } = useBrowseUrl();
  const query = params.get("q") ?? "";
  const sort = sorting.find((item) => item === params.get("sort")) ?? "recent";
  const list = (params.get("layout") ?? "grid") === "list";
  const folderId = params.get("folder");
  const [action, setAction] = useState<FolderAction | null>(null);
  const [saveTemplate, setSaveTemplate] = useState<SaveTemplateTarget | null>(null);
  const [publishTarget, setPublishTarget] = useState<PortfolioPublishTarget | null>(null);
  const [createRequest, setCreateRequest] = useState<CreateDialogRequest | null>(null);
  const urlTemplateId = params.get("templateId")?.trim() || null;
  const urlTemplate = params.get("template");
  const urlCreate = params.get("create");
  const urlCreateRequest: CreateDialogRequest | null = urlTemplateId
    ? { kind: "template", templateId: urlTemplateId }
    : urlTemplate === "verdant"
      ? { kind: "verdant" }
      : urlCreate === "1"
        ? { kind: "blank" }
        : null;
  const activeCreate = createRequest ?? urlCreateRequest;
  const updateSearch = useCallback((value: string) => replace({ q: value || null }, true), [replace]);
  const [searchReset, setSearchReset] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const selected = folders.find((item) => item.id === folderId);
  const active = view === "all" && selected ? null : view;
  const empty = active === "all" && !selected && counts.all === 0;

  useEffect(() => {
    function find(event: KeyboardEvent) {
      if (event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey) && !document.querySelector("dialog[open], [data-guided-tour]")) {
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
          onCreateProject={(template) => setCreateRequest({ kind: template ?? "blank" })}
        />
      )}
      <header className={styles.heading}>
        <h2>{active ? t(active) : selected?.name}<small>{total}</small></h2>
        <button type="button" aria-haspopup="dialog" className={styles.primary} data-tour="studio-create-project" onClick={() => setCreateRequest({ kind: "blank" })}>
          <Icon name="plus" size={17} />{st("new")}
        </button>
      </header>
      {!empty && (
        <div className={styles.controls}>
          <label className={styles.search}>
            <Icon name="search" size={17} />
            <BrowseSearchInput key={searchReset} ref={search} query={query} onSearch={updateSearch} placeholder={t("search")} label={t("search")} />
            <kbd>Ctrl K</kbd>
          </label>
          <label className={styles.sort}>
            <Icon name="filter" size={15} />
            <select value={sort} aria-label={t("sort")} onChange={(event) => push({ sort: event.target.value }, true)}>
              {sorting.map((item) => <option key={item} value={item}>{t(item)}</option>)}
            </select>
          </label>
          <BrowseLayoutToggle />
        </div>
      )}
      {projects.length ? (
        <BrowseGallery list={list} className={styles.gallery}>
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
        </BrowseGallery>
      ) : (
        <StudioHubEmpty
          icon={query ? "search" : "folder"}
          title={query ? t("noResult") : empty ? st("emptyTitle") : t("empty")}
          description={query ? undefined : empty ? st("description") : t(active === "favorites" ? "emptyFavorites" : active === "shared" ? "emptyShared" : active === "archived" ? "emptyArchive" : "emptyFolder")}
          action={query ? <button className={styles.clearSearch} type="button" onClick={() => { setSearchReset((value) => value + 1); replace({ q: null }, true); }}>{t("clear")}</button> : undefined}
        />
      )}
      <StudioPagination
        page={page}
        totalPages={totalPages}
        total={total}
        pageSize={limit}
        itemCount={projects.length}
      />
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
      {activeCreate && (
        <UniverseCreateDialog
          open
          copy={studioCopy}
          folderId={selected?.id}
          templates={templates}
          template={activeCreate.kind === "verdant" ? "verdant" : undefined}
          templateId={activeCreate.kind === "template" ? activeCreate.templateId : undefined}
          onClose={() => {
            setCreateRequest(null);
            if (urlCreateRequest) replaceLocal({ create: null, template: null, templateId: null });
          }}
        />
      )}
    </>
  );
}
