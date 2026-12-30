"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useMessages, useTranslations } from "next-intl";
import { useState, type MouseEvent, type ReactNode } from "react";
import { ChangePasswordMenuItem } from "@/app/password-change/forced-password-change-dialog";
import { SignOut } from "@/app/sign-out";
import { Icon } from "@/app/studio-icon";
import { UserAvatar } from "@/app/user-avatar";
import { routing, type Locale } from "@/i18n/routing";
import { notifyError } from "@/lib/ui/toast";
import logo from "@/public/brand/kisalora-studio-icon.png";
import { Dropdown } from "./dropdown";
import styles from "./studio.module.css";

function localePath(path: string, locale: Locale) {
  return path.replace(/^\/(?:en|id)(?=\/|$)/, `/${locale}`);
}

export function WorkspaceBar({ base, brandLabel, name, avatarUrl, accountLabel, canChangePassword, persistLocale = false,
  project = false, sidebar, collapseButton, toggle, accountLinks, tools, center, children, signOutMessage }: {
  base: string;
  brandLabel: string;
  name: string;
  avatarUrl?: string | null;
  accountLabel: string;
  canChangePassword?: boolean;
  persistLocale?: boolean;
  project?: boolean;
  sidebar?: { collapsed: boolean };
  collapseButton?: ReactNode;
  toggle?: ReactNode;
  accountLinks: ReactNode;
  tools?: ReactNode;
  center?: ReactNode;
  children?: ReactNode;
  signOutMessage?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const locale = useLocale();
  const t = useTranslations("hub");
  const studio = useTranslations("studio");
  const { passwordChange } = useMessages();
  const [switching, setSwitching] = useState(false);

  async function changeLanguage(event: MouseEvent<HTMLAnchorElement>, next: Locale) {
    if (next === locale || switching) {
      event.preventDefault();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const { pathname, search, hash } = window.location;
    const target = `${localePath(pathname, next)}${search}${hash}`;
    if (!persistLocale) {
      router.push(target);
      return;
    }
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
      router.push(target);
      router.refresh();
    } catch {
      notifyError(studio("unavailable"));
    } finally {
      setSwitching(false);
    }
  }

  const brandSlot = (
    <div className={styles.brandRail}>
      <Link href={base} className={styles.brand} data-workspace-brand="" aria-label={`Kisalora · ${brandLabel}`}>
        <Image alt="" src={logo} width={32} height={32} sizes="32px" />
        <span>Kisalora</span>
      </Link>
      {collapseButton}
    </div>
  );

  const accountSlot = (
    <div className={styles.accountCluster} data-tour="studio-account-menu">
      <Dropdown label={`${locale.toUpperCase()} — ${studio("locale")}`} align="end" className={styles.languagePicker}
        summary={<span className={styles.languageSummary}><Icon name="globe" size={15} /><span>{locale.toUpperCase()}</span></span>}>
        {routing.locales.map((language) => <a key={language} href={localePath(pathname, language)} lang={language}
          aria-current={language === locale ? "page" : undefined} aria-disabled={switching || language === locale}
          onClick={(event) => void changeLanguage(event, language)}>
          <span>{studio(language === "en" ? "english" : "indonesian")}</span>
          {locale === language && <Icon name="check" size={15} />}
        </a>)}
      </Dropdown>
      <Dropdown label={t("account")} align="end" summary={<UserAvatar name={name} avatarUrl={avatarUrl} size={30} className={styles.avatar} />}>
        <div className={styles.accountName}><strong>{name}</strong>{accountLabel && <span>{accountLabel}</span>}</div>
        {accountLinks}
        {canChangePassword && <ChangePasswordMenuItem copy={passwordChange} />}
        <SignOut confirmation={signOutMessage ?? studio("signOutConfirm")} confirmationTitle={studio("signOutConfirmTitle")}
          destination={`/${locale}/sign-in`} failed={studio("signOutFailed")} label={studio("signOut")} />
      </Dropdown>
    </div>
  );

  return <header className={styles.bar} data-project={project} data-has-center={Boolean(center)}
    data-hub-sidebar={Boolean(sidebar)} data-sidebar-collapsed={sidebar?.collapsed ?? false}>
    {center ? (
      <>
        <div className={styles.barStart}>
          {toggle}
          {brandSlot}
          {children}
        </div>
        <div className={styles.barCenter}>{center}</div>
        <div className={styles.barEnd}>
          {tools}
          {accountSlot}
        </div>
      </>
    ) : (
      <>
        {toggle}
        {brandSlot}
        {children}
        {tools}
        {accountSlot}
      </>
    )}
  </header>;
}
