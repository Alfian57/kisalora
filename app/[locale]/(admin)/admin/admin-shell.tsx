"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";
import { BrowseUrlProvider } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { WorkspaceBar } from "../../(studio)/studio/chrome/workspace-bar";
import chrome from "../../(studio)/studio/chrome/studio.module.css";
import { AdminSearch } from "./admin-search";
import { adminSectionGroups, adminSections, type AdminSectionGroup } from "./sections";
import styles from "./admin.module.css";

type NavSection = {
  segment: string;
  group: AdminSectionGroup;
  title: string;
  href: string;
  icon: (typeof adminSections)[number]["icon"];
  keywords: string;
};

export function AdminShell({ name, avatarUrl, canChangePassword, children, modal }: {
  name: string;
  avatarUrl?: string | null;
  canChangePassword?: boolean;
  children: ReactNode;
  modal?: ReactNode;
}) {
  const t = useTranslations("admin");
  const p = useTranslations("portfolio");
  const h = useTranslations("hub");
  const locale = useLocale();
  const active = useSelectedLayoutSegment() ?? "";
  const [collapsed, setCollapsed] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const base = `/${locale}/admin`;
  const sections: NavSection[] = adminSections.map(({ segment, group, label, title, icon }) => ({
    segment,
    group,
    icon,
    href: segment ? `${base}/${segment}` : base,
    title: t(label),
    keywords: title === "moderationTitle" ? p(title) : t(title),
  }));
  const groups = adminSectionGroups.map(({ id, labelKey }) => ({
    id,
    label: labelKey ? t(labelKey) : undefined,
    items: sections.filter((item) => item.group === id),
  }));

  return (
    <BrowseUrlProvider>
      <div aria-hidden={modal ? true : undefined} inert={modal ? true : undefined} data-admin="" className={styles.adminShell}>
        <WorkspaceBar
          base={base}
          brandLabel={t("title")}
          name={name}
          avatarUrl={avatarUrl}
          accountLabel={t("title")}
          canChangePassword={canChangePassword}
          sidebar={{ collapsed }}
          signOutMessage={t("signOutMessage")}
          accountLinks={<Link href={`/${locale}`}><Icon name="home" />{t("home")}</Link>}
          toggle={(
            <Tooltip content={t("navigation")} side="bottom">
              <button
                className={styles.menuToggle}
                type="button"
                ref={menu}
                aria-haspopup="dialog"
                aria-label={t("navigation")}
                onClick={() => drawer.current?.showModal()}
              >
                <Icon name="menu" />
              </button>
            </Tooltip>
          )}
          collapseButton={(
            <Tooltip content={h(collapsed ? "expand" : "collapse")} side="bottom">
              <button
                type="button"
                className={chrome.collapseToggle}
                aria-controls="admin-sidebar"
                aria-expanded={!collapsed}
                aria-label={h(collapsed ? "expand" : "collapse")}
                onClick={() => setCollapsed((value) => !value)}
              >
                <Icon name={collapsed ? "chevronRight" : "chevronLeft"} size={16} />
              </button>
            </Tooltip>
          )}
        >
          {modal ? <span className={chrome.tools} /> : <AdminSearch base={base} locale={locale} pages={sections} />}
        </WorkspaceBar>
        <div className={styles.adminBody} data-collapsed={collapsed}>
          <aside id="admin-sidebar" className={styles.adminSidebar}>
            {!modal && <AdminNav groups={groups} active={active} label={t("navigation")} collapsed={collapsed} />}
          </aside>
          <main className={styles.adminContent}>{children}</main>
        </div>
        <WorkspaceDialog
          ref={drawer}
          title={t("navigation")}
          className={styles.mobileDrawer}
          onClose={() => menu.current?.focus()}
        >
          <AdminNav groups={groups} active={active} label={t("navigation")} onNavigate={() => drawer.current?.close()} />
        </WorkspaceDialog>
      </div>
      {modal}
    </BrowseUrlProvider>
  );
}

function AdminNav({ groups, active, label, collapsed = false, onNavigate }: {
  groups: ReadonlyArray<{ id: AdminSectionGroup; label?: string; items: ReadonlyArray<NavSection> }>;
  active: string;
  label: string;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <nav className={styles.adminNav} aria-label={label}>
      {groups.map(({ id, label: groupLabel, items }) => (
        <div key={id} className={styles.navGroup} data-primary={id === "primary" || undefined}>
          {groupLabel && <p className={styles.navGroupLabel}>{groupLabel}</p>}
          <div className={styles.navGroupItems}>
            {items.map(({ segment, title, href, icon }) => (
              <Tooltip key={segment} content={title} side="right" disabled={!collapsed}>
                <Link
                  href={href}
                  prefetch={false}
                  onClick={onNavigate}
                  aria-current={active === segment ? "page" : undefined}
                  aria-label={title}
                >
                  <Icon name={icon} size={17} /><span>{title}</span>
                </Link>
              </Tooltip>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
}
