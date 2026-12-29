"use client";

import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useBrowseUrl } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import css from "./creator-portfolio.module.css";

type CreatorTab = "projects" | "community";

export function CreatorProfileTabs({
  projectsLabel,
  projectsCount,
  projectsNotice,
  communityLabel,
  communityCount,
  tabListLabel,
  projectsPanel,
  communityPanel,
}: {
  projectsLabel: string;
  projectsCount: number;
  projectsNotice: string;
  communityLabel: string;
  communityCount: number;
  tabListLabel: string;
  projectsPanel: ReactNode;
  communityPanel: ReactNode;
}) {
  const { params, pushLocal } = useBrowseUrl();
  const uid = useId();
  const projectsTabRef = useRef<HTMLButtonElement>(null);
  const communityTabRef = useRef<HTMLButtonElement>(null);

  const activeTab: CreatorTab = params.get("tab") === "community" ? "community" : "projects";

  function selectTab(next: CreatorTab) {
    if (next === activeTab) return;
    if (next === "community") {
      pushLocal({ tab: "community", project: null }, true);
    } else {
      pushLocal({ tab: null }, true);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, current: CreatorTab) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next: CreatorTab =
      event.key === "Home"
        ? "projects"
        : event.key === "End"
          ? "community"
          : current === "projects"
            ? "community"
            : "projects";
    selectTab(next);
    (next === "projects" ? projectsTabRef : communityTabRef).current?.focus();
  }

  const projectsTabId = `${uid}-tab-projects`;
  const communityTabId = `${uid}-tab-community`;
  const projectsPanelId = `${uid}-panel-projects`;
  const communityPanelId = `${uid}-panel-community`;

  return (
    <div className={css.tabsSection}>
      <div className={css.tabsToolbar}>
        <div className={css.tabsBar} role="tablist" aria-label={tabListLabel}>
          <button
            ref={projectsTabRef}
            id={projectsTabId}
            type="button"
            role="tab"
            className={css.tabBtn}
            aria-selected={activeTab === "projects"}
            aria-controls={projectsPanelId}
            tabIndex={activeTab === "projects" ? 0 : -1}
            onClick={() => selectTab("projects")}
            onKeyDown={(event) => handleKeyDown(event, "projects")}
          >
            <span>{projectsLabel}</span>
            <span className={css.tabCount}>{projectsCount}</span>
          </button>

          <button
            ref={communityTabRef}
            id={communityTabId}
            type="button"
            role="tab"
            className={css.tabBtn}
            aria-selected={activeTab === "community"}
            aria-controls={communityPanelId}
            tabIndex={activeTab === "community" ? 0 : -1}
            onClick={() => selectTab("community")}
            onKeyDown={(event) => handleKeyDown(event, "community")}
          >
            <span>{communityLabel}</span>
            <span className={css.tabCount}>{communityCount}</span>
          </button>
        </div>

        {activeTab === "projects" && (
          <Tooltip content={projectsNotice} side="top">
            <button type="button" className={css.infoBtn} aria-label={projectsNotice}>
              <Icon name="lock" size={15} />
            </button>
          </Tooltip>
        )}
      </div>

      {activeTab === "projects" ? (
        <section
          id={projectsPanelId}
          role="tabpanel"
          aria-labelledby={projectsTabId}
          className={css.section}
        >
          {projectsPanel}
        </section>
      ) : (
        <section
          id={communityPanelId}
          role="tabpanel"
          aria-labelledby={communityTabId}
          className={css.section}
        >
          {communityPanel}
        </section>
      )}
    </div>
  );
}
