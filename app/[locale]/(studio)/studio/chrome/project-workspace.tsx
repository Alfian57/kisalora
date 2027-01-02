"use client";

import Link from "next/link";
import { useSearchParams, useSelectedLayoutSegments } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type CSSProperties, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { Icon, type IconName } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { studioPath, type StudioMode } from "@/modules/universe/preferences";
import type { TourId } from "@/modules/universe/tours";
import { StudioBar, useStudioAccount, useStudioTour } from "./studio-root";
import { ProjectSwitcher } from "./project-switcher";
import { UniverseCommandPalette } from "./universe-command-palette";
import { GuidedTour } from "../tour/guided-tour";
import styles from "./project-workspace.module.css";

const icons: Record<StudioMode, IconName> = {
  overview: "home", ai: "sparkles", characters: "users", relationships: "network", places: "mapPin", world: "globe", assets: "image", stories: "film",
  script: "script", storyboard: "storyboard", edit: "timeline", audio: "audio", export: "download",
};

const primaryModes: readonly StudioMode[] = ["overview", "characters", "stories", "assets", "ai"];
const secondaryModes: readonly StudioMode[] = ["relationships", "places", "world"];
const secondaryModeSet = new Set<StudioMode>(secondaryModes);

type Project = {
  id: string;
  name: string;
  path: string;
  role: "owner" | "editor" | "reviewer";
  archived: boolean;
  accentColor?: string | null;
};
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

function activeProjectTour(section: string | undefined, storyId: string | undefined, tool: string | undefined): TourId | null {
  if (!section) return "project";
  if (section === "ai") return "ai";
  if (section === "characters") return "characters";
  if (section === "relationships") return "relationships";
  if (section === "places") return "places";
  if (section === "world") return "world";
  if (section === "assets") return "assets";
  if (section === "stories") {
    if (!storyId) return "stories";
    return tool === "sequencer" ? "sequencer" : "storyboard";
  }
  return null;
}

export function ProjectWorkspace({ children, project, projects }: WorkspaceProps) {
  const locale = useLocale();
  const t = useTranslations("hub");
  const st = useTranslations("studio");
  const at = useTranslations("analytics");
  const ux = useTranslations("universeUx");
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
  const trailer = section === "trailer";
  const owner = project.role === "owner";
  const canEdit = project.role !== "reviewer" && !project.archived;
  const activeTourId = activeProjectTour(section, storyId, tool);
  const tourDone = activeTourId ? Boolean(tour?.tourState[activeTourId] ?? account.tourState?.[activeTourId]) : true;
  const inSecondaryTool = trailer || secondaryModeSet.has(mode);
  const routeScope = inSecondaryTool ? (trailer ? "trailer" : mode) : "core";
  const [moreOverride, setMoreOverride] = useState<{ scope: string; open: boolean } | null>(null);
  const moreOpen = moreOverride?.scope === routeScope ? moreOverride.open : inSecondaryTool;
  const morePanelId = useId();

  useEffect(() => {
    if (project.archived || team || settings || trailer || tool === "sequencer" || mode === "overview") return;
    // Only a mounted, visited page changes the personal resume target. Next may prefetch links.
    const timer = window.setTimeout(() => {
      void fetch(`/api/v1/universes/${project.id}/preferences`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify({ lastMode: mode, lastStoryId: activeStoryId }),
      }).catch(() => undefined);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [activeStoryId, mode, project.archived, project.id, settings, team, tool, trailer]);

  const renderModeLink = (entry: StudioMode, inDrawer: boolean, groupDesc: string) => {
    const isActive = !team && !settings && !trailer && (
      mode === entry || (entry === "stories" && (mode === "script" || mode === "storyboard" || mode === "edit"))
    );
    const link = (
      <Link
        key={entry}
        href={studioPath(project.path, entry)}
        prefetch={false}
        aria-current={isActive ? "page" : undefined}
        data-tool={inDrawer ? undefined : entry}
        onClick={() => drawer.current?.close()}
        aria-label={t(entry)}
      >
        <Icon size={18} name={icons[entry]} />
        <span>{t(entry)}</span>
      </Link>
    );
    return inDrawer ? link : (
      <Tooltip key={entry} content={t(entry)} description={groupDesc} side="right">
        {link}
      </Tooltip>
    );
  };

  const renderNav = (inDrawer: boolean) => {
    const coreModes = primaryModes.filter((entry) => entry !== "ai" || owner);
    const trailerLink = (
      <Link
        href={`${project.path}/trailer`}
        prefetch={false}
        aria-current={trailer ? "page" : undefined}
        data-tool={inDrawer ? undefined : "trailer"}
        onClick={() => drawer.current?.close()}
        aria-label={t("trailer")}
      >
        <Icon size={18} name="timeline" />
        <span>{t("trailer")}</span>
      </Link>
    );
    const moreToggle = (
      <button
        type="button"
        className={styles.moreToggle}
        data-tool={inDrawer ? undefined : "more-tools"}
        aria-expanded={moreOpen}
        aria-controls={`${morePanelId}-${inDrawer ? "drawer" : "rail"}`}
        aria-label={t("moreTools")}
        onClick={() => setMoreOverride({ scope: routeScope, open: !moreOpen })}
      >
        <Icon size={17} name={moreOpen ? "chevronUp" : "more"} />
        <span>{t("moreTools")}</span>
      </button>
    );

    return (
      <nav aria-label={t("nav")} className={styles.nav}>
        <div className={styles.navPrimary}>
          <div className={styles.navGroup}>
            {inDrawer && <span className={styles.navGroupLabel}>{t("coreProduction")}</span>}
            {coreModes.map((entry) =>
              renderModeLink(entry, inDrawer, entry === "overview" ? ux("groupOverview") : ux("groupProduction")),
            )}
          </div>

          <div className={styles.navGroup}>
            {inDrawer ? moreToggle : (
              <Tooltip content={t("moreTools")} description={t("moreToolsHint")} side="right">
                {moreToggle}
              </Tooltip>
            )}
            {moreOpen && (
              <div
                id={`${morePanelId}-${inDrawer ? "drawer" : "rail"}`}
                className={styles.morePanel}
              >
                {secondaryModes.map((entry) => renderModeLink(entry, inDrawer, ux("groupBible")))}
                {inDrawer ? trailerLink : (
                  <Tooltip content={t("trailer")} description={ux("groupProduction")} side="right">
                    {trailerLink}
                  </Tooltip>
                )}
              </div>
            )}
          </div>
        </div>
        {owner && (
          <div className={styles.navFooter}>
            {inDrawer ? (
              <>
                <Link href={`${project.path}/collaboration`} prefetch={false}
                  aria-current={team ? "page" : undefined} aria-label={t("collaboration")}
                  onClick={() => drawer.current?.close()}><Icon name="users" size={17} /><span>{t("collaboration")}</span></Link>
                <Link href={`${project.path}/settings`} prefetch={false}
                  aria-current={settings ? "page" : undefined} aria-label={at("settingsNav")}
                  onClick={() => drawer.current?.close()}><Icon name="settings" size={17} /><span>{at("settingsNav")}</span></Link>
              </>
            ) : (
              <>
                <Tooltip content={t("collaboration")} side="right">
                  <Link href={`${project.path}/collaboration`} prefetch={false} data-tool="collaboration"
                    aria-current={team ? "page" : undefined} aria-label={t("collaboration")}
                    onClick={() => drawer.current?.close()}><Icon name="users" size={17} /><span>{t("collaboration")}</span></Link>
                </Tooltip>
                <Tooltip content={at("settingsNav")} side="right">
                  <Link href={`${project.path}/settings`} prefetch={false} data-tool="settings"
                    aria-current={settings ? "page" : undefined} aria-label={at("settingsNav")}
                    onClick={() => drawer.current?.close()}><Icon name="settings" size={17} /><span>{at("settingsNav")}</span></Link>
                </Tooltip>
              </>
            )}
          </div>
        )}
      </nav>
    );
  };

  const accentStyle = project.accentColor
    ? ({ "--studio-accent": project.accentColor } as CSSProperties)
    : undefined;

  return (
    <div style={accentStyle}>
      <StudioBar
        activeTour={activeTourId ?? undefined}
        showTourButton={Boolean(activeTourId)}
        center={(
          <UniverseCommandPalette
            universeId={project.id}
            projectPath={project.path}
            isOwner={owner}
          />
        )}
        toggle={
          <Tooltip content={t("nav")} side="bottom">
            <button className={styles.menuToggle} ref={menu} type="button" aria-haspopup="dialog" aria-label={t("nav")}
              onClick={() => drawer.current?.showModal()}><Icon name="menu" /></button>
          </Tooltip>
        }
      >
        <Tooltip content={t("goToProjects")} side="bottom">
          <Link className={styles.backLink} href={base} aria-label={t("goToProjects")}>
            <Icon name="chevronLeft" size={18} />
          </Link>
        </Tooltip>
        <ProjectSwitcher type="project" current={project}
          items={projects.map((item) => ({ ...item, path: `${base}/universes/${item.id}` }))}
          action={{ label: st("new"), href: `${base}?create=1` }} />
        {!canEdit && <span className={styles.readOnly}>{t("readOnly")}</span>}
      </StudioBar>
      <div className={styles.workbench}>
        <div className={styles.rail}>
          {renderNav(false)}
        </div>
        <main className={styles.content}>{children}</main>
      </div>
      <WorkspaceDialog className={styles.drawer} ref={drawer} title={t("nav")} onClose={() => menu.current?.focus()}
        headerAction={
          <Tooltip content={t("close")} side="bottom">
            <button autoFocus type="button" onClick={() => drawer.current?.close()} aria-label={t("close")}>
              <Icon name="close" />
            </button>
          </Tooltip>
        }>
        <Link className={styles.drawerHome} href={base} onClick={() => drawer.current?.close()}>
          <Icon name="chevronLeft" />{t("home")}
        </Link>
        {renderNav(true)}
      </WorkspaceDialog>
      {activeTourId && (
        <GuidedTour
          key={`${project.id}:${activeTourId}`}
          tourId={activeTourId}
          autoStart={!account.restricted && !tourDone}
          blocked={Boolean(account.restricted)}
          replaySignal={tour?.replaySignals[activeTourId] ?? 0}
          onFinished={(action) => tour?.markTourDone(activeTourId, action)}
        />
      )}
    </div>
  );
}
