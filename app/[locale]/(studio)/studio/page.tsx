import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import { listUniverses } from "@/modules/universe/service";
import styles from "@/app/workspace.module.css";
import { UniverseStateButton } from "./universe-state-button";

export default async function StudioPage() {
  const [locale, t, format] = await Promise.all([getLocale(), getTranslations("studio"), getFormatter()]);
  const { id: ownerId } = await requireAccount(locale);
  const [{ items }, { items: trash }] = await Promise.all([
    listUniverses(ownerId, { limit: 30 }),
    listUniverses(ownerId, { limit: 30 }, "trash"),
  ]);
  const studio = `/${locale}/studio`;

  return (
    <>
      <h1 className={styles.title}>{t("title")}</h1>
      <p className={styles.intro}>{t("description")}</p>
      {items.length === 0 ? (
        <section className={styles.panel}>
          <h2 className={styles.cardTitle}>{t("emptyTitle")}</h2>
          <p className={styles.cardText}>{t("emptyDescription")}</p>
          <a className={styles.primary} href={`${studio}/universes/new`}>{t("new")}</a>
        </section>
      ) : (
        <>
          <a className={styles.primary} href={`${studio}/universes/new`}>{t("new")}</a>
          <div className={styles.grid}>
            {items.map((universe) => (
              <article className={styles.panel} key={universe.id}>
                <h2 className={styles.cardTitle}><a href={`${studio}/universes/${universe.id}`}>{universe.name}</a></h2>
                {universe.description && <p className={styles.cardText}>{universe.description}</p>}
                <p className={styles.cardText}>
                  {universe.archivedAt ? t("archived") : t("updated", {
                    date: format.dateTime(universe.updatedAt, { dateStyle: "medium" }),
                  })}
                </p>
                {universe.ownerUserId !== ownerId && <p className={styles.cardText}>{t("sharedProject")}</p>}
                <a className={styles.secondary} href={`${studio}/universes/${universe.id}`}>
                  {universe.archivedAt ? t("archived") : t("edit")}
                </a>
              </article>
            ))}
          </div>
        </>
      )}
      {trash.length > 0 && (
        <section className={styles.grid} aria-label={t("trashTitle")}>
          {trash.map((universe) => (
            <article className={styles.panel} key={universe.id}>
              <h2 className={styles.cardTitle}>{universe.name}</h2>
              <p className={styles.cardText}>{t("trashTitle")}</p>
              <UniverseStateButton action="restore" destination={studio} failed={t("unavailable")} id={universe.id} label={t("restore")} />
            </article>
          ))}
        </section>
      )}
    </>
  );
}
