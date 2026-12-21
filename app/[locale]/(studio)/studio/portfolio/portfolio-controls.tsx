"use client";

import Link from "next/link";
import { useState } from "react";
import type { Locale } from "@/i18n/routing";
import styles from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import { PortfolioEntryForm } from "./portfolio-entry";
import { PortfolioProfileForm } from "./portfolio-profile";
import type { Entry, Profile } from "./portfolio-data";
import layout from "./portfolio.module.css";

export function PortfolioWorkspace({ profile: initialProfile, projects, copy, locale, newProjectLabel, cursor, nextCursor }: {
  profile: Profile | null;
  projects: { id: string; name: string; entry?: Entry }[];
  copy: typeof messages.portfolio;
  locale: Locale;
  newProjectLabel: string;
  cursor?: string;
  nextCursor: string | null;
}) {
  const [profile, setProfile] = useState(initialProfile);
  const base = `/${locale}/studio`;
  return <>
    <Link className={styles.breadcrumb} href={base}>{copy.back}</Link>
    <h1 className={styles.title}>{copy.settingsTitle}</h1>
    <p className={styles.intro}>{copy.settingsDescription}</p>
    <section className={`${styles.panel} ${layout.profile}`} aria-labelledby="portfolio-profile">
      <header className={layout.header}>
        <h2 className={styles.cardTitle} id="portfolio-profile">{copy.profileTitle}</h2>
        <span className={layout.badge} data-public={Boolean(profile?.isPublic)}>
          {profile?.isPublic ? copy.profilePublicStatus : copy.profilePrivateStatus}
        </span>
      </header>
      {profile?.isPublic && <Link className={styles.secondary} href={`/${locale}/creators/${profile.slug}`}>{copy.openPublic}</Link>}
      <PortfolioProfileForm copy={copy} profile={profile} onSaved={setProfile} />
    </section>
    <section className={styles.section} id="project-previews" aria-labelledby="portfolio-projects">
      <h2 className={styles.cardTitle} id="portfolio-projects">{copy.projectsTitle}</h2>
      <p className={styles.cardText}>{copy.projectsDescription}</p>
      {!profile && !!projects.length && <p className={styles.cardText}>{copy.profileNotSaved}</p>}
      {projects.length ? <div className={layout.cards}>
        {projects.map(({ id, name, entry }) => <PortfolioEntryForm copy={copy} entry={entry} key={id} profile={profile}
          universeId={id} universeName={name} />)}
      </div> : <div className={`${styles.panel} ${layout.empty}`}>
        <p>{cursor ? copy.noMoreProjects : copy.noProjects}</p>
        {!cursor && <Link className={styles.secondary} href={`${base}/universes/new`}>{newProjectLabel}</Link>}
      </div>}
      {(cursor || nextCursor) && <nav className={layout.pagination} aria-label={copy.projectPages}>
        {cursor && <Link className={styles.secondary} href={`${base}/portfolio#project-previews`}>{copy.latestProjects}</Link>}
        {nextCursor && <Link className={styles.secondary} href={`${base}/portfolio?cursor=${nextCursor}#project-previews`}>{copy.olderProjects}</Link>}
      </nav>}
    </section>
  </>;
}
