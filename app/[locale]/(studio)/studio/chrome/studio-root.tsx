"use client";

import { useSelectedLayoutSegments } from "next/navigation";
import { createContext, useContext, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { Icon } from "@/app/studio-icon";
import type { StudioSidebarData } from "@/modules/universe/hub";
import { StudioHubSidebar } from "./studio-hub-sidebar";
import styles from "./studio.module.css";
import { WorkspaceBar } from "./workspace-bar";

export type StudioAccount = {
  name: string;
  plan: string;
  credits: number;
  mock: boolean;
  projects: number;
  projectLimit: number;
  storage: number;
  storageLimit: number;
  restricted?: boolean;
  canChangePassword?: boolean;
};

const Account = createContext<StudioAccount | null>(null);
const SidebarState = createContext<{ collapsed: boolean; toggle: () => void } | null>(null);

export function useStudioAccount() {
  const value = useContext(Account);
  if (!value) throw new Error("Studio account unavailable.");
  return value;
}

export function useStudioSidebar() {
  const value = useContext(SidebarState);
  if (!value) throw new Error("Studio sidebar state unavailable.");
  return value;
}

export function StudioRoot({ account, sidebar, children, modal }: {
  account: StudioAccount;
  sidebar: StudioSidebarData;
  children: ReactNode;
  modal?: ReactNode;
}) {
  const [root, page, project] = useSelectedLayoutSegments();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const inProject = root === "studio" && page === "universes" && Boolean(project) && project !== "new";

  return (
    <Account.Provider value={account}>
      <SidebarState.Provider value={{ collapsed: sidebarCollapsed, toggle: () => setSidebarCollapsed((value) => !value) }}>
        <div aria-hidden={modal ? true : undefined} inert={modal ? true : undefined}>
          {inProject ? children : (
            <>
              <StudioBar hubSidebar sidebarCollapsed={sidebarCollapsed} />
              <div className={styles.hubShell} data-sidebar-collapsed={sidebarCollapsed}>
                <StudioHubSidebar data={sidebar} account={account} collapsed={sidebarCollapsed} />
                <main className={styles.hubMain}>{children}</main>
              </div>
            </>
          )}
        </div>
        {modal}
      </SidebarState.Provider>
    </Account.Provider>
  );
}

export function StudioBar({ children, toggle, hubSidebar = false, sidebarCollapsed = false }: {
  children?: ReactNode;
  toggle?: ReactNode;
  sidebarCollapsed?: boolean;
  hubSidebar?: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations("hub");
  const studio = useTranslations("studio");
  const account = useStudioAccount();
  const { collapsed, toggle: toggleSidebar } = useStudioSidebar();
  const base = `/${locale}/studio`;
  const entries = (
    <>
      <Link href={base}><Icon name="folder" />{t("home")}</Link>
      <Link href={`${base}/billing`}><Icon name="wallet" />{t("billing")}</Link>
      <Link href={`${base}/settings`}><Icon name="settings" />{studio("settings")}</Link>
    </>
  );

  return (
    <WorkspaceBar
      base={base}
      brandLabel={t("home")}
      name={account.name}
      accountLabel={account.plan}
      canChangePassword={account.canChangePassword}
      persistLocale
      project={Boolean(children)}
      sidebar={hubSidebar ? { collapsed: sidebarCollapsed } : undefined}
      collapseButton={hubSidebar && (
        <button
          type="button"
          className={styles.collapseToggle}
          title={t(collapsed ? "expand" : "collapse")}
          aria-label={t(collapsed ? "expand" : "collapse")}
          aria-controls="project-hub-sidebar"
          aria-expanded={!collapsed}
          onClick={toggleSidebar}
        >
          <Icon name={collapsed ? "chevronRight" : "chevronLeft"} size={16} />
        </button>
      )}
      toggle={toggle}
      accountLinks={entries}
      tools={(
        <>
          <div className={styles.tools} id="studio-actions" />
          {!account.restricted && (
            <Link className={styles.balance} href={`${base}/billing`}>
              <Icon name="wallet" size={16} />
              <span>{t("credits", { count: account.credits })}</span>
              {account.mock && <small>{t("mock")}</small>}
            </Link>
          )}
        </>
      )}
    >
      {children}
    </WorkspaceBar>
  );
}
