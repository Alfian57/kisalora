import { getLocale, getMessages } from "next-intl/server";
import styles from "@/app/workspace.module.css";
import { UniverseForm } from "../../universe-form";
import { UniverseStateButton } from "../../universe-state-button";
import { CreativeAction } from "./creative-controls";
import { ownedUniverse } from "./owned-universe";

export default async function UniversePage({ params }: PageProps<"/[locale]/studio/universes/[id]">) {
  const [locale, { studio: copy, creative, assets }, { id }] = await Promise.all([getLocale(), getMessages(), params]);
  const { ownerId, universe, path } = await ownedUniverse(id);
  const studio = `/${locale}/studio`;

  return (
    <div className={styles.narrow}>
      <a className={styles.breadcrumb} href={studio}>{copy.title}</a>
      <div className={styles.panel}>
        <h1 className={styles.title}>{universe.name}</h1>
        <p className={styles.intro}>{universe.archivedAt ? copy.readOnly : copy.edit}</p>
        <nav aria-label={creative.workspace} className={styles.actions}>
          <a className={styles.secondary} href={`${path}/characters`}>{creative.characters}</a>
          <a className={styles.secondary} href={`${path}/world`}>{creative.locations}</a>
          <a className={styles.secondary} href={`${path}/stories`}>{creative.stories}</a>
          <a className={styles.secondary} href={`${path}/assets`}>{assets.title}</a>
          {universe.ownerUserId === ownerId && <a className={styles.secondary} href={`${path}/collaboration`}>{creative.collaboration}</a>}
          {universe.ownerUserId === ownerId && <CreativeAction copy={creative} file={`kisalora-${id}.json`} label={creative.export} path={`/api/v1/universes/${id}/exports`} />}
        </nav>
        <div className={styles.section}>
          {universe.ownerUserId !== ownerId ? (
            <p className={styles.cardText}>{creative.sharedProject}</p>
          ) : universe.archivedAt ? (
            <>
              {universe.description && <p className={styles.cardText}>{universe.description}</p>}
              <UniverseStateButton action="restore" destination={studio} failed={copy.unavailable} id={id} label={copy.restore} />
            </>
          ) : (
            <UniverseForm copy={copy} defaultLanguage={locale} destination={`${studio}/universes`} universe={universe} />
          )}
        </div>
      </div>
      <div className={`${styles.actions} ${styles.section}`}>
        {universe.ownerUserId === ownerId && !universe.archivedAt && (
          <UniverseStateButton action="archive" destination={studio} failed={copy.unavailable} id={id} label={copy.archive} />
        )}
        {universe.ownerUserId === ownerId && <UniverseStateButton action="delete" confirmation={{ message: copy.confirmTrash, subject: universe.name }} destination={studio} failed={copy.unavailable} id={id} label={copy.trash} />}
      </div>
    </div>
  );
}
