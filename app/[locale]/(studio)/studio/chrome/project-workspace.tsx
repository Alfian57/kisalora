"use client";

import Link from "next/link";
import { useSearchParams, useSelectedLayoutSegments } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { Icon, type IconName } from "@/app/studio-icon";
import { studioPath, type StudioMode } from "@/modules/universe/preferences";
import { StudioBar } from "./studio-root";
import { ProjectSwitcher } from "./project-switcher";
import styles from "./project-workspace.module.css";

const icons: Record<StudioMode, IconName> = {
  overview: "home", ai: "sparkles", characters: "users", relationships: "network", places: "mapPin", world: "globe", assets: "image", stories: "film",
  script: "script", storyboard: "storyboard", edit: "timeline", audio: "audio", export: "download",
};

const sidebarModes: readonly StudioMode[] = [
  "overview", "ai", "characters", "relationships", "places", "world", "assets", "stories", "script", "storyboard", "edit",
];

type Episode = { id: string; title: string; season: number | null; episode: number | null };
type Project = { id: string; name: string; path: string; role: "owner" | "editor" | "reviewer"; archived: boolean };
type WorkspaceProps = {
  children: ReactNode;
  project: Project;
  projects: Pick<Project, "id" | "name">[];
  episodes: Episode[];
  recentId?: string | null;
};
function selectedMode(section: string, storyId: string, tool: string, mode: string | null): StudioMode {
  if (section === "ai" || section === "characters" || section === "relationships" || section === "places" || section === "world" || section === "assets") return section;
  if (section !== "stories") return "overview";
  if (!storyId) return "stories";
  if (tool === "sequencer") return "edit";
  return mode === "script" ? "script" : "storyboard";
}

export function ProjectWorkspace({ children, project, projects, episodes, recentId }: WorkspaceProps) {
  const locale = useLocale();
  const t = useTranslations("hub");
  const st = useTranslations("studio");
  const at = useTranslations("analytics");
  const [section, storyId, tool] = useSelectedLayoutSegments();
  const view = useSearchParams().get("mode");
  const mode = selectedMode(section, storyId, tool, view);
  const [previousStory, setPreviousStory] = useState(recentId);
  const drawer = useRef<HTMLDialogElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const base = `/${locale}/studio`;
  const currentStory = episodes.find((story) => story.id === (storyId || previousStory)) ?? episodes[0];
  const team = section === "collaboration";
  const settings = section === "settings";
  const owner = project.role === "owner";
  const canEdit = project.role !== "reviewer" && !project.archived;
  if (storyId && storyId !== previousStory) setPreviousStory(storyId);

  useEffect(() => {
    if (project.archived || team || settings || tool === "sequencer" || mode === "overview") return;
    // Only a mounted, visited page changes the personal resume target. Next may prefetch links.
    const timer = window.setTimeout(() => {
      void fetch(`/api/v1/universes/${project.id}/preferences`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify({ lastMode: mode, lastStoryId: storyId || undefined }),
      }).catch(() => undefined);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [mode, project.archived, project.id, settings, storyId, team, tool]);

  const switchMode = storyId ? mode : "storyboard";
  const dialogue = switchMode === "storyboard" && view === "dialogue";
  const nav = <nav aria-label={t("nav")} className={styles.nav}>
    <div className={styles.navPrimary}>
      {sidebarModes.map((entry) => {
        if (!currentStory && ["script", "storyboard", "edit"].includes(entry)) return null;
        return <Link key={entry} href={studioPath(project.path, entry, currentStory?.id)} prefetch={false}
          aria-current={!team && !settings && mode === entry ? "page" : undefined} data-tool={entry}
          onClick={() => drawer.current?.close()} title={t(entry)} aria-label={t(entry)}>
          <Icon size={18} name={icons[entry]} />
          <span>{t(entry)}</span>
        </Link>;
      })}
    </div>
    {owner && <div className={styles.navFooter}>
      <Link href={`${project.path}/collaboration`} prefetch={false}
        aria-current={team ? "page" : undefined} title={t("collaboration")} aria-label={t("collaboration")}
        onClick={() => drawer.current?.close()}><Icon name="users" size={17} /><span>{t("collaboration")}</span></Link>
      <Link href={`${project.path}/settings`} prefetch={false}
        aria-current={settings ? "page" : undefined} title={at("settingsNav")} aria-label={at("settingsNav")}
        onClick={() => drawer.current?.close()}><Icon name="settings" size={17} /><span>{at("settingsNav")}</span></Link>
    </div>}
  </nav>;

  return <>
    <StudioBar toggle={<button className={styles.menuToggle} ref={menu} type="button" aria-haspopup="dialog" aria-label={t("nav")}
      onClick={() => drawer.current?.showModal()}><Icon name="menu" /></button>}>
      <Link className={styles.backLink} href={base} aria-label={t("goToProjects")} title={t("goToProjects")}>
        <Icon name="chevronLeft" size={18} />
      </Link>
      <ProjectSwitcher type="project" current={project}
        items={projects.map((item) => ({ ...item, path: `${base}/universes/${item.id}` }))}
        action={{ label: st("new"), href: `${base}/universes/new` }} />
      {currentStory && <>
        <span className={styles.separator} aria-hidden="true">/</span>
        <ProjectSwitcher type="episode" current={{ id: currentStory.id, name: currentStory.title }}
          items={episodes.map((item) => ({ id: item.id, name: item.title,
            caption: item.season && item.episode ? t("episode", { season: item.season, episode: item.episode }) : t("film"),
            path: studioPath(project.path, switchMode, item.id) + (dialogue ? "?mode=dialogue" : "") }))}
          action={canEdit ? { label: t("newStory"), href: `${project.path}/stories` } : undefined} />
      </>}
      {!canEdit && <span className={styles.readOnly}>{t("readOnly")}</span>}
    </StudioBar>
    <div className={styles.workbench}>
      <div className={styles.rail}>
        {nav}
      </div>
      <main className={styles.content}>{children}</main>
    </div>
    <WorkspaceDialog className={styles.drawer} ref={drawer} title={t("nav")} onClose={() => menu.current?.focus()}
      headerAction={<button autoFocus type="button" onClick={() => drawer.current?.close()} aria-label={t("close")}>
        <Icon name="close" />
      </button>}>
      <Link className={styles.drawerHome} href={base} onClick={() => drawer.current?.close()}>
        <Icon name="chevronLeft" />{t("home")}
      </Link>
      {nav}
    </WorkspaceDialog>
  </>;
}
