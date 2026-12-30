"use client";

import { BrowseUrlProvider } from "@/app/browse-url";
import { useSelectedLayoutSegments } from "next/navigation";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import type { StudioSidebarData } from "@/modules/universe/hub";
import type { TourId, TourStatus, UserTourState } from "@/modules/universe/tours";
import { GuidedTour } from "../tour/guided-tour";
import { tourTitles } from "../tour/tour-steps";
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
  replaySignals: Partial<Record<TourId, number>>;
  tourState: UserTourState;
  replayTour: (tourId: TourId) => void;
  markTourDone: (tourId: TourId, status: TourStatus) => void;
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
  const [root, page, project] = useSelectedLayoutSegments();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [replaySignals, setReplaySignals] = useState<Partial<Record<TourId, number>>>({});
  const [tourState, setTourState] = useState<UserTourState>(() => ({ ...(account.tourState ?? {}) }));
  const inProject = root === "studio" && page === "universes" && Boolean(project) && project !== "new";
  const inStudioHub = root === "studio" && (!page || hubSegments.has(page));
  const onPrimaryHub = root === "studio" && !page;

  const replayTour = useCallback((tourId: TourId) => {
    setReplaySignals((prev) => ({ ...prev, [tourId]: (prev[tourId] ?? 0) + 1 }));
  }, []);

  const markTourDone = useCallback((tourId: TourId, status: TourStatus) => {
    setTourState((prev) => ({
      ...prev,
      [tourId]: { status, updatedAt: new Date().toISOString() },
    }));
  }, []);

  return (
    <BrowseUrlProvider>
      <Account.Provider value={account}>
        <SidebarState.Provider value={{ collapsed: sidebarCollapsed, toggle: () => setSidebarCollapsed((value) => !value) }}>
          <TourContext.Provider value={{ replaySignals, tourState, replayTour, markTourDone }}>
            <div aria-hidden={modal ? true : undefined} inert={modal ? true : undefined}>
              {inProject ? children : (
                <>
                  <StudioBar hubSidebar sidebarCollapsed={sidebarCollapsed} activeTour="studio" showTourButton={inStudioHub} />
                  <div className={styles.hubShell} data-sidebar-collapsed={sidebarCollapsed}>
                    <StudioHubSidebar data={sidebar} account={account} collapsed={sidebarCollapsed} />
                    <main className={styles.hubMain}>{children}</main>
                  </div>
                  {inStudioHub && (
                    <GuidedTour
                      tourId="studio"
                      autoStart={onPrimaryHub && !account.restricted && !tourState.studio}
                      blocked={Boolean(account.restricted || modal)}
                      replaySignal={replaySignals.studio ?? 0}
                      onFinished={(action) => markTourDone("studio", action)}
                    />
                  )}
                </>
              )}
            </div>
            {modal}
          </TourContext.Provider>
        </SidebarState.Provider>
      </Account.Provider>
    </BrowseUrlProvider>
  );
}

export function StudioBar({ children, center, toggle, hubSidebar = false, sidebarCollapsed = false, activeTour, showTourButton = true }: {
  children?: ReactNode;
  center?: ReactNode;
  toggle?: ReactNode;
  sidebarCollapsed?: boolean;
  hubSidebar?: boolean;
  activeTour?: TourId;
  showTourButton?: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations("hub");
  const studio = useTranslations("studio");
  const account = useStudioAccount();
  const { collapsed, toggle: toggleSidebar } = useStudioSidebar();
  const tour = useStudioTour();
  const base = `/${locale}/studio`;
  const resolvedTour: TourId = activeTour ?? (children ? "project" : "studio");
  const tourPageTitle = locale === "id" ? tourTitles[resolvedTour].id : tourTitles[resolvedTour].en;
  const tourLabel = locale === "id" ? `Panduan: ${tourPageTitle}` : `Tour: ${tourPageTitle}`;
  const entries = (
    <>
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
      project={Boolean(children || center)}
      center={center}
      sidebar={hubSidebar ? { collapsed: sidebarCollapsed } : undefined}
      collapseButton={hubSidebar && (
        <Tooltip content={t(collapsed ? "expand" : "collapse")} side="bottom">
          <button
            type="button"
            className={styles.collapseToggle}
            aria-label={t(collapsed ? "expand" : "collapse")}
            aria-controls="project-hub-sidebar"
            aria-expanded={!collapsed}
            onClick={toggleSidebar}
          >
            <Icon name={collapsed ? "chevronRight" : "chevronLeft"} size={16} />
          </button>
        </Tooltip>
      )}
      toggle={toggle}
      accountLinks={entries}
      tools={(
        <>
          {!center && <div className={styles.tools} id="studio-actions" />}
          {showTourButton && !account.restricted && tour && (
            <Tooltip content={tourLabel} side="bottom">
              <button
                type="button"
                className={styles.tourReplay}
                aria-label={tourLabel}
                data-tour-replay={resolvedTour}
                onClick={() => tour.replayTour(resolvedTour)}
              >
                ?
              </button>
            </Tooltip>
          )}
          {!account.restricted && (
            <Tooltip content={account.mock ? `${t("billing")} · ${t("mock")}` : t("billing")} side="bottom">
              <Link className={styles.balance} href={`${base}/billing`} data-tour="studio-credits">
                <Icon name="wallet" size={16} />
                <span>{t("credits", { count: account.credits })}</span>
                {account.mock && <small>{t("mock")}</small>}
              </Link>
            </Tooltip>
          )}
        </>
      )}
    >
      {children}
    </WorkspaceBar>
  );
}
