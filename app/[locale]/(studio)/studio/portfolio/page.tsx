import { Suspense } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import { listUniverses } from "@/modules/universe/service";
import { readPortfolioWorkspace } from "@/modules/portfolio/service";
import styles from "@/app/workspace.module.css";
import { PortfolioEntryForm, PortfolioProfileForm } from "./portfolio-controls";

async function PortfolioSettingsContent() {
  const [locale, t] = await Promise.all([getLocale(), getTranslations("portfolio")]);
  const account = await requireAccount(locale);
  const [{ profile, entries }, { items: universes }] = await Promise.all([
    readPortfolioWorkspace(account.id), listUniverses(account.id, { limit: 30 }),
  ]);
  const byUniverse = new Map(entries.map((entry) => [entry.universeId, entry]));
  const copy = {
    slug: t("slug"), slugPlaceholder: t("slugPlaceholder"), displayName: t("displayName"),
    displayNamePlaceholder: t("displayNamePlaceholder"), bio: t("bio"), bioPlaceholder: t("bioPlaceholder"),
    makePublic: t("makePublic"), privacy: t("privacy"),
    save: t("save"), working: t("working"), saved: t("saved"), failed: t("failed"), entryTitle: t("entryTitle"),
    entryTitlePlaceholder: t("entryTitlePlaceholder"), preview: t("preview"), previewPlaceholder: t("previewPlaceholder"),
    publishThis: t("publishThis"), profileMustBePublic: t("profileMustBePublic"),
    saveEntry: t("saveEntry"), hidden: t("hidden"), unpublish: t("unpublish"),
  };
  return <div>
    <a className={styles.breadcrumb} href={`/${locale}/studio`}>{t("back")}</a>
    <h1 className={styles.title}>{t("settingsTitle")}</h1>
    <p className={styles.intro}>{t("settingsDescription")}</p>
    <section className={`${styles.panel} ${styles.narrow}`}>
      <h2 className={styles.cardTitle}>{t("profileTitle")}</h2>
      <PortfolioProfileForm copy={copy} profile={profile} />
      {profile?.isPublic && <p className={styles.section}><a href={`/${locale}/creators/${profile.slug}`}>{t("openPublic")}</a></p>}
    </section>
    <section className={styles.section}>
      <h2 className={styles.cardTitle}>{t("projectsTitle")}</h2>
      <p className={styles.cardText}>{t("projectsDescription")}</p>
      {universes.some((universe) => universe.ownerUserId === account.id && !universe.archivedAt) ? <div className={styles.grid}>
        {universes.filter((universe) => universe.ownerUserId === account.id && !universe.archivedAt).map((universe) => <PortfolioEntryForm
          copy={copy} entry={byUniverse.get(universe.id)} key={universe.id} profilePublic={profile?.isPublic ?? false}
          universeId={universe.id} universeName={universe.name}
        />)}
      </div> : <p className={styles.cardText}>{t("noProjects")}</p>}
    </section>
  </div>;
}

export const instant = false;

export default async function PortfolioSettingsPage() {
  const t = await getTranslations("portfolio");
  return <Suspense fallback={<p role="status" className={styles.cardText}>{t("loading")}</p>}>
    <PortfolioSettingsContent />
  </Suspense>;
}
