"use client";

import { useRouter, useSelectedLayoutSegments } from "next/navigation";
import { createContext, useContext, useState, type MouseEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import Image from "next/image";
import { Icon } from "@/app/studio-icon";
import logo from "@/app/icon.png";
import { notifyError } from "@/lib/ui/toast";
import type { Locale } from "@/i18n/routing";
import { SignOut } from "../studio-actions";
import { Dropdown } from "./dropdown";
import styles from "./studio.module.css";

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

export function StudioRoot({ account, children, modal }: { account: StudioAccount; children: ReactNode; modal?: ReactNode }) {
  const [page, project] = useSelectedLayoutSegments();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const inProject = page === "universes" && project && project !== "new";
  const hubPage = !page || ["favorites", "shared", "archived", "trash"].includes(page);
  return <Account.Provider value={account}>
    <SidebarState.Provider value={{ collapsed: sidebarCollapsed, toggle: () => setSidebarCollapsed((value) => !value) }}>
      <div aria-hidden={modal ? true : undefined} inert={modal ? true : undefined}>
        {inProject ? children : <>
          <StudioBar hubSidebar={hubPage} sidebarCollapsed={hubPage && sidebarCollapsed} />
          <main className={hubPage ? styles.hubContent : styles.accountContent}>{children}</main>
        </>}
      </div>
      {modal}
    </SidebarState.Provider>
  </Account.Provider>;
}

export function StudioBar({ children, toggle, hubSidebar = false, sidebarCollapsed = false }: {
  children?: ReactNode; toggle?: ReactNode; sidebarCollapsed?: boolean; hubSidebar?: boolean;
}) {
  const router = useRouter();
  const locale = useLocale();
  const t = useTranslations("hub");
  const account = useStudioAccount();
  const { collapsed, toggle: toggleSidebar } = useStudioSidebar();
  const studio = useTranslations("studio");
  const [switching, setSwitching] = useState(false);
  const base = `/${locale}/studio`;
  const initial = Array.from(account.name.trim())[0]?.toLocaleUpperCase(locale) ?? "K";

  async function changeLanguage(event: MouseEvent<HTMLAnchorElement>, next: Locale) {
    event.preventDefault();
    if (next === locale || switching) return;
    setSwitching(true);
    try {
      const response = await fetch("/api/v1/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: next }),
      });
      if (!response.ok) {
        notifyError(studio("unavailable"));
        return;
      }
      const path = window.location.pathname.replace(/^\/(?:en|id)(?=\/|$)/, `/${next}`);
      router.push(`${path}${window.location.search}${window.location.hash}`);
      router.refresh();
    } catch {
      notifyError(studio("unavailable"));
    } finally {
      setSwitching(false);
    }
  }

  return (
    <header className={styles.bar} data-project={Boolean(children)} data-hub-sidebar={hubSidebar} data-sidebar-collapsed={sidebarCollapsed}>
      {toggle}
      <div className={styles.brandRail}>
        <Link href={base} className={styles.brand} aria-label={`Kisalora · ${t("home")}`}>
          <Image alt="" src={logo} width={32} height={32} unoptimized />
          <span>Kisalora</span>
        </Link>
        {hubSidebar && <button type="button" className={styles.collapseToggle} title={t(collapsed ? "expand" : "collapse")}
          aria-label={t(collapsed ? "expand" : "collapse")} aria-controls="project-hub-sidebar"
          aria-expanded={!collapsed} onClick={toggleSidebar}>
          <Icon name={collapsed ? "chevronRight" : "chevronLeft"} size={16} />
        </button>}
      </div>
      {children || <nav className={styles.globalNav} aria-label={studio("navigation")}>
        <Link href={base}><Icon name="folder" size={16} />{t("home")}</Link>
        <Link href={`${base}/portfolio`}><Icon name="grid" size={16} />{t("portfolio")}</Link>
      </nav>}
      <div className={styles.tools} id="studio-actions" />
      <Link className={styles.jobs} href={`${base}/jobs`} aria-label={t("jobs")} title={t("jobs")}>
        <Icon name="jobs" /><span>{t("jobs")}</span>
      </Link>
      {!account.restricted && <Link className={styles.balance} href={`${base}/billing`}>
        <Icon name="wallet" size={16} />
        <span>{t("credits", { count: account.credits })}</span>
        {account.mock && <small>{t("mock")}</small>}
      </Link>}
      <Dropdown label={studio("locale")} align="end" className={styles.languagePicker}
        summary={<span className={styles.languageSummary}><Icon name="globe" size={15} /><span>{locale.toUpperCase()}</span></span>}>
        {(["en", "id"] as const).map((language) => <a key={language} href={`/${language}/studio`} lang={language}
          aria-current={language === locale ? "page" : undefined} aria-disabled={switching || language === locale}
          onClick={(event) => void changeLanguage(event, language)}>
          <span>{studio(language === "en" ? "english" : "indonesian")}</span>
          {language === locale && <Icon name="check" size={15} />}
        </a>)}
      </Dropdown>
      <Dropdown label={t("account")} align="end" summary={<span className={styles.avatar}>{initial}</span>}>
        <div className={styles.accountName}><strong>{account.name}</strong><span>{account.plan}</span></div>
        <Link href={base}><Icon name="folder" />{t("home")}</Link>
        <Link href={`${base}/portfolio`}><Icon name="grid" />{t("portfolio")}</Link>
        <Link href={`${base}/jobs`}><Icon name="jobs" />{t("jobs")}</Link>
        <Link href={`${base}/billing`}><Icon name="wallet" />{t("billing")}</Link>
        <Link href={`${base}/settings`}><Icon name="settings" />{studio("settings")}</Link>
        <SignOut confirmation={studio("signOutConfirm")} confirmationTitle={studio("signOutConfirmTitle")}
          destination={`/${locale}/sign-in`} failed={studio("signOutFailed")} label={studio("signOut")} />
      </Dropdown>
    </header>
  );
}
