"use client";

import { useSelectedLayoutSegments } from "next/navigation";
import { createContext, useContext, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { Icon } from "@/app/studio-icon";
import type { StudioSidebarData } from "@/modules/universe/hub";
import type { TourId, UserTourState } from "@/modules/universe/tours";
import { GuidedTour } from "../tour/guided-tour";
import { SupportChatWidget } from "../../../support-chat-widget";
import { StudioHubSidebar } from "./studio-hub-sidebar";
import styles from "./studio.module.css";
import { WorkspaceBar } from "./workspace-bar";

export type StudioAccount = {
  name: string;
  avatarUrl?: string | null;
  plan: string;
  credits: number;
  mock: boolean;
  projects: number;
  projectLimit: number;
  storage: number;
  storageLimit: number;
  restricted?: boolean;
  canChangePassword?: boolean;
  tourState?: UserTourState;
};

const Account = createContext<StudioAccount | null>(null);
const SidebarState = createContext<{ collapsed: boolean; toggle: () => void } | null>(null);
const TourContext = createContext<{
  studioReplay: number;
  projectReplay: number;
  replayTour: (tourId: TourId) => void;
} | null>(null);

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

export function useStudioTour() {
  return useContext(TourContext);
}

const hubSegments = new Set(["favorites", "shared", "archived"]);

export function StudioRoot({ account, sidebar, children, modal }: {
  account: StudioAccount;
  sidebar: StudioSidebarData;
  children: ReactNode;
  modal?: ReactNode;
}) {
  const locale = useLocale();
  const [root, page, project] = useSelectedLayoutSegments();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [studioReplay, setStudioReplay] = useState(0);
  const [projectReplay, setProjectReplay] = useState(0);
  const inProject = root === "studio" && page === "universes" && Boolean(project) && project !== "new";
  const inStudioHub = root === "studio" && (!page || hubSegments.has(page));

  function replayTour(tourId: TourId) {
    if (tourId === "project") setProjectReplay((v) => v + 1);
    else setStudioReplay((v) => v + 1);
  }

  return (
    <Account.Provider value={account}>
      <SidebarState.Provider value={{ collapsed: sidebarCollapsed, toggle: () => setSidebarCollapsed((value) => !value) }}>
        <TourContext.Provider value={{ studioReplay, projectReplay, replayTour }}>
          <div aria-hidden={modal ? true : undefined} inert={modal ? true : undefined}>
            {inProject ? children : (
              <>
                <StudioBar hubSidebar sidebarCollapsed={sidebarCollapsed} />
                <div className={styles.hubShell} data-sidebar-collapsed={sidebarCollapsed}>
                  <StudioHubSidebar data={sidebar} account={account} collapsed={sidebarCollapsed} />
                  <main className={styles.hubMain}>{children}</main>
                </div>
                {inStudioHub && (
                  <GuidedTour
                    tourId="studio"
                    autoStart={!account.restricted && !account.tourState?.studio}
                    blocked={Boolean(account.restricted || modal)}
                    replaySignal={studioReplay}
                  />
                )}
              </>
            )}
          </div>
          {modal}
          {!account.restricted && !modal && <SupportChatWidget locale={locale} />}
        </TourContext.Provider>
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
  const tour = useStudioTour();
  const base = `/${locale}/studio`;
  const activeTour: TourId = children ? "project" : "studio";
  const tourLabel = locale === "id" ? "Panduan fitur" : "Feature tour";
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
      avatarUrl={account.avatarUrl}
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
          {!account.restricted && tour && (
            <button
              type="button"
              className={styles.tourReplay}
              title={tourLabel}
              aria-label={tourLabel}
              data-tour-replay={activeTour}
              onClick={() => tour.replayTour(activeTour)}
            >
              ?
            </button>
          )}
          {!account.restricted && (
            <Link className={styles.balance} href={`${base}/billing`} data-tour="studio-credits">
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
