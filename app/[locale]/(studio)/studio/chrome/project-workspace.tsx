"use client";

import Link from "next/link";
import { useSearchParams, useSelectedLayoutSegments } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef } from "react";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { Icon, type IconName } from "@/app/studio-icon";
import { studioPath, type StudioMode } from "@/modules/universe/preferences";
import { StudioBar, useStudioAccount, useStudioTour } from "./studio-root";
import { ProjectSwitcher } from "./project-switcher";
import { GuidedTour } from "../tour/guided-tour";
import styles from "./project-workspace.module.css";

const icons: Record<StudioMode, IconName> = {
  overview: "home", ai: "sparkles", characters: "users", relationships: "network", places: "mapPin", world: "globe", assets: "image", stories: "film",
  script: "script", storyboard: "storyboard", edit: "timeline", audio: "audio", export: "download",
};

const sidebarModes: readonly StudioMode[] = [
  "overview", "ai", "characters", "relationships", "places", "world", "assets", "stories", "script", "storyboard", "edit",
];

type Project = { id: string; name: string; path: string; role: "owner" | "editor" | "reviewer"; archived: boolean };
type WorkspaceProps = {
  children: ReactNode;
  project: Project;
  projects: Pick<Project, "id" | "name">[];
};

function selectedMode(section: string, storyId: string, tool: string, mode: string | null): StudioMode {
  if (section === "ai" || section === "characters" || section === "relationships" || section === "places" || section === "world" || section === "assets") return section;
  if (section !== "stories") return "overview";
  if (!storyId) return "stories";
  if (tool === "sequencer") return "edit";
  return mode === "script" ? "script" : "storyboard";
}

export function ProjectWorkspace({ children, project, projects }: WorkspaceProps) {
  const locale = useLocale();
  const t = useTranslations("hub");
  const st = useTranslations("studio");
  const at = useTranslations("analytics");
  const account = useStudioAccount();
  const tour = useStudioTour();
  const [section, storyId, tool] = useSelectedLayoutSegments();
  const view = useSearchParams().get("mode");
  const mode = selectedMode(section, storyId, tool, view);
  const drawer = useRef<HTMLDialogElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const base = `/${locale}/studio`;
  const activeStoryId = section === "stories" && storyId ? storyId : undefined;
  const team = section === "collaboration";
  const settings = section === "settings";
  const owner = project.role === "owner";
  const canEdit = project.role !== "reviewer" && !project.archived;

  useEffect(() => {
    if (project.archived || team || settings || tool === "sequencer" || mode === "overview") return;
    // Only a mounted, visited page changes the personal resume target. Next may prefetch links.
    const timer = window.setTimeout(() => {
      void fetch(`/api/v1/universes/${project.id}/preferences`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify({ lastMode: mode, lastStoryId: activeStoryId }),
      }).catch(() => undefined);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [activeStoryId, mode, project.archived, project.id, settings, team, tool]);

  const nav = <nav aria-label={t("nav")} className={styles.nav}>
    <div className={styles.navPrimary}>
      {sidebarModes.map((entry) => {
        if (!activeStoryId && ["script", "storyboard", "edit"].includes(entry)) return null;
        return <Link key={entry} href={studioPath(project.path, entry, activeStoryId)} prefetch={false}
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
    <GuidedTour
      tourId="project"
      autoStart={!account.restricted && !account.tourState?.project}
      blocked={Boolean(account.restricted)}
      replaySignal={tour?.projectReplay ?? 0}
    />
  </>;
}
