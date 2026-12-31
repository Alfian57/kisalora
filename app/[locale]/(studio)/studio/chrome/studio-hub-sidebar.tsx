"use client";

import Link from "next/link";
import { useSearchParams, useSelectedLayoutSegments } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type DragEvent } from "react";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import type { StudioSidebarData } from "@/modules/universe/hub";
import { FolderDialog, type FolderAction, usePreferences } from "../hub/folder-actions";
import { Dropdown } from "./dropdown";
import styles from "./studio-hub-sidebar.module.css";

export type SidebarAccountInfo = {
  plan: string;
  projects: number;
  projectLimit: number;
  storage: number;
  storageLimit: number;
  restricted?: boolean;
};

const projectTabs = {
  all: "grid",
  favorites: "star",
  shared: "users",
  archived: "archive",
} as const;
const projectTabKeys = Object.keys(projectTabs) as (keyof typeof projectTabs)[];
const hubSegments = new Set(["favorites", "shared", "archived"]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function Usage({ account }: { account: SidebarAccountInfo }) {
  const locale = useLocale();
  const t = useTranslations("hub");
  if (account.restricted) return null;
  const formatStorage = (value: number) => new Intl.NumberFormat(locale, {
    style: "unit",
    unit: value >= 1e9 ? "gigabyte" : "megabyte",
    maximumFractionDigits: 1,
  }).format(value >= 1e9 ? value / 1e9 : value / 1e6);

  return (
    <Link href={`/${locale}/studio/billing`} className={styles.usage}>
      <span><Icon name="drive" size={16} />{t("storage")} <strong>{account.plan}</strong></span>
      <progress max={account.storageLimit} value={account.storage} aria-label={t("storage")} />
      <small>{formatStorage(account.storage)} / {formatStorage(account.storageLimit)}</small>
      <small>{t("usage", { used: account.projects, limit: account.projectLimit })}</small>
    </Link>
  );
}

export function StudioHubSidebar({ data, account, collapsed }: {
  data: StudioSidebarData;
  account: SidebarAccountInfo;
  collapsed: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations("hub");
  const st = useTranslations("studio");
  const mkt = useTranslations("templateLibrary");
  const tm = useTranslations("teams");
  const [root, segment] = useSelectedLayoutSegments();
  const searchParams = useSearchParams();
  const { save } = usePreferences();
  const [action, setAction] = useState<FolderAction | null>(null);
  const [dragTarget, setDragTarget] = useState("");

  const inStudio = root === "studio";
  const inProjectHub = inStudio && (!segment || hubSegments.has(segment));
  const selectedFolderId = inStudio && !segment ? searchParams.get("folder") : null;
  const base = `/${locale}/studio`;

  function categoryHref(target: keyof typeof projectTabs, selectedFolder?: string) {
    const browse = new URLSearchParams();
    if (inProjectHub) {
      const term = (searchParams.get("q") ?? "").trim();
      if (term) browse.set("q", term);
      const currentSort = searchParams.get("sort");
      if (currentSort) browse.set("sort", currentSort);
      const currentLayout = searchParams.get("layout");
      if (currentLayout) browse.set("layout", currentLayout);
    }
    if (selectedFolder) browse.set("folder", selectedFolder);
    const path = `${base}${target === "all" ? "" : `/${target}`}`;
    const queryString = browse.toString();
    return queryString ? `${path}?${queryString}` : path;
  }

  function dropProps(targetFolderId: string) {
    return {
      "data-dragging": dragTarget === targetFolderId,
      onDragOver(event: DragEvent) {
        if (!event.dataTransfer.types.includes("application/x-kisalora-project")) return;
        event.preventDefault();
        setDragTarget(targetFolderId);
      },
      onDragLeave() { setDragTarget(""); },
      onDrop(event: DragEvent) {
        event.preventDefault();
        setDragTarget("");
        const id = event.dataTransfer.getData("application/x-kisalora-project");
        if (uuidPattern.test(id)) void save(id, { folderId: targetFolderId === "all" ? null : targetFolderId });
      },
    };
  }

  function isProjectTabActive(key: keyof typeof projectTabs) {
    if (!inStudio) return false;
    if (key === "all") return !segment && !selectedFolderId;
    return segment === key;
  }

  function isWorkspaceActive(key: "templates" | "portfolio" | "template-library" | "teams" | "jobs" | "mcp" | "referrals" | "tickets") {
    if (key === "portfolio") return (inStudio && segment === "portfolio") || root === "creators";
    return inStudio && segment === key;
  }

  const secondaryWorkspaceLinks = [
    { key: "templates" as const, href: `${base}/templates`, icon: "copy" as const, label: t("templates"), count: data.counts.templates },
    { key: "template-library" as const, href: `${base}/template-library`, icon: "copy" as const, label: mkt("title") },
    { key: "teams" as const, href: `${base}/teams`, icon: "users" as const, label: tm("title") },
    { key: "portfolio" as const, href: `${base}/portfolio`, icon: "globe" as const, label: t("portfolio") },
    { key: "mcp" as const, href: `${base}/mcp`, icon: "network" as const, label: t("mcp") },
    { key: "referrals" as const, href: `${base}/referrals`, icon: "star" as const, label: locale === "id" ? "Referral Kredit" : "Referrals" },
    { key: "tickets" as const, href: `${base}/tickets`, icon: "ticket" as const, label: t("tickets") },
  ];
  const inSecondaryWorkspace = secondaryWorkspaceLinks.some((item) => isWorkspaceActive(item.key));
  const workspaceScope = inSecondaryWorkspace ? (segment ?? root ?? "secondary") : "primary";
  const [moreWorkspaceOverride, setMoreWorkspaceOverride] = useState<{ scope: string; open: boolean } | null>(null);
  const moreWorkspaceOpen = moreWorkspaceOverride?.scope === workspaceScope ? moreWorkspaceOverride.open : inSecondaryWorkspace;
  const moreWorkspaceId = useId();

  return (
    <>
      <aside id="project-hub-sidebar" className={styles.sidebar} data-collapsed={collapsed}>
        <nav className={styles.primaryNav} aria-label={st("navigation")} data-tour="studio-sidebar-nav">
          {projectTabKeys.map((key) => (
            <Tooltip key={key} content={t(key)} side="right" disabled={!collapsed}>
              <Link
                href={categoryHref(key)}
                aria-current={isProjectTabActive(key) ? "page" : undefined}
                aria-label={collapsed ? t(key) : undefined}
                {...(key === "all" ? dropProps("all") : {})}
              >
                <Icon name={projectTabs[key]} size={17} />
                <span>{t(key)}</span>{" "}
                <small>{data.counts[key]}</small>
              </Link>
            </Tooltip>
          ))}
        </nav>

        <section className={styles.workspaceSection} aria-label={t("workspaceGroup")} data-tour="studio-workspace-links">
          <header>
            <span>{t("workspaceGroup")}</span>
          </header>
          <nav className={styles.workspaceNav} aria-label={t("workspaceGroup")}>
            <Tooltip content={t("jobs")} side="right" disabled={!collapsed}>
              <Link
                href={`${base}/jobs`}
                aria-current={isWorkspaceActive("jobs") ? "page" : undefined}
                aria-label={t("jobs")}
              >
                <Icon name="jobs" size={17} />
                <span>{t("jobs")}</span>
              </Link>
            </Tooltip>
            <Tooltip content={t("moreWorkspace")} side="right" disabled={!collapsed}>
              <button
                type="button"
                className={styles.workspaceMoreToggle}
                aria-expanded={moreWorkspaceOpen}
                aria-controls={moreWorkspaceId}
                aria-label={collapsed ? t("moreWorkspace") : undefined}
                onClick={() => setMoreWorkspaceOverride({ scope: workspaceScope, open: !moreWorkspaceOpen })}
              >
                <Icon name={moreWorkspaceOpen ? "chevronUp" : "more"} size={16} />
                <span>{t("moreWorkspace")}</span>
              </button>
            </Tooltip>
            {moreWorkspaceOpen && (
              <div id={moreWorkspaceId} className={styles.workspaceMoreGroup}>
                {secondaryWorkspaceLinks.map((item) => (
                  <Tooltip key={item.key} content={item.label} side="right" disabled={!collapsed}>
                    <Link
                      href={item.href}
                      aria-current={isWorkspaceActive(item.key) ? "page" : undefined}
                      aria-label={item.label}
                    >
                      <Icon name={item.icon} size={17} />
                      <span>{item.label}</span>
                      {"count" in item && typeof item.count === "number" && <small>{item.count}</small>}
                    </Link>
                  </Tooltip>
                ))}
              </div>
            )}
          </nav>
        </section>

        <section className={styles.folders} aria-label={t("folders")}>
          <header>
            <Tooltip content={t("privateFolders")} side="right">
              <span>{t("folders")}</span>
            </Tooltip>
            <Tooltip content={t("createFolder")} side="right">
              <button
                type="button"
                aria-label={t("createFolder")}
                onClick={() => setAction({ action: "createFolder" })}
              >
                <Icon name="folderPlus" size={17} />
              </button>
            </Tooltip>
          </header>
          {data.folders.map((folder) => (
            <div key={folder.id} className={styles.folderRow} {...dropProps(folder.id)}>
              <Tooltip content={folder.name} side="right" disabled={!collapsed}>
                <Link
                  href={categoryHref("all", folder.id)}
                  aria-label={folder.name}
                  aria-current={selectedFolderId === folder.id ? "page" : undefined}
                >
                  <Icon name="folder" size={16} />
                  <span>{folder.name}</span>
                </Link>
              </Tooltip>
              <Dropdown label={t("folderOptions", { name: folder.name })} align="end" summary={<Icon name="more" size={16} />}>
                <button type="button" onClick={() => setAction({ action: "renameFolder", folder })}>
                  <Icon name="edit" />{t("renameFolder")}
                </button>
                <button type="button" onClick={() => setAction({ action: "deleteFolder", folder })}>
                  <Icon name="trash" />{t("deleteFolder")}
                </button>
              </Dropdown>
            </div>
          ))}
        </section>

        <Usage account={account} />
      </aside>
      {action && <FolderDialog current={action} folders={data.folders} close={() => setAction(null)} />}
    </>
  );
}
