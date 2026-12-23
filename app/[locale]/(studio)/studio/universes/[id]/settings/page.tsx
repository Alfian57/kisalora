import Link from "next/link";
import { redirect } from "next/navigation";
import { getMessages, getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { coverOptions } from "@/modules/universe/overview";
import { SaveTemplateButton } from "../../../save-template-dialog";
import { UniverseForm } from "../../../universe-form";
import { UniverseStateButton } from "../../../universe-state-button";
import { CreativeAction } from "../creative-controls";
import { ownedUniverse } from "../owned-universe";
import styles from "../overview.module.css";

export const instant = false;

export default async function UniverseSettingsPage({ params }: PageProps<"/[locale]/studio/universes/[id]/settings">) {
  const [{ id, locale }, { studio: copy, creative }, t, at] = await Promise.all([
    params, getMessages(), getTranslations("hub"), getTranslations("analytics"),
  ]);
  const { ownerId, universe, path, role } = await ownedUniverse(id);
  if (role !== "owner") redirect(path);

  const studio = `/${locale}/studio`;
  const covers = !universe.archivedAt ? await coverOptions(ownerId, id) : [];
  const actions = (
    <div className={styles.actions}>
      <SaveTemplateButton target={{ id, name: universe.name, description: universe.description, genre: universe.genre }} />
      <CreativeAction copy={creative} file={`kisalora-${id}.json`} label={t("exportData")} path={`/api/v1/universes/${id}/exports`} />
      {!universe.archivedAt
        ? <UniverseStateButton action="archive" destination={studio} failed={copy.unavailable} id={id} label={copy.archive} />
        : <UniverseStateButton action="restore" destination={path} failed={copy.unavailable} id={id} label={copy.restore} />}
      <UniverseStateButton
        action="delete"
        confirmation={{ message: copy.confirmTrash, subject: universe.name }}
        destination={studio}
        failed={copy.unavailable}
        id={id}
        label={copy.trash}
      />
    </div>
  );

  return (
    <div className={styles.overview}>
      <div className={styles.settingsHeader}>
        <Link className={styles.backLink} href={path}>
          <Icon name="chevronLeft" size={15} />{t("overview")}
        </Link>
        <div className={styles.settingsHero}>
          <h1><Icon name="settings" size={20} />{t("settings")}</h1>
          <p>{at("settingsSubtitle")}</p>
        </div>
      </div>

      <section className={styles.settings} aria-labelledby="project-settings-form">
        <h2 className={styles.settingsTitle} id="project-settings-form">
          <Icon name="edit" size={17} />{t("projectInfo")}
        </h2>
        {!universe.archivedAt ? (
          <UniverseForm
            copy={copy}
            defaultLanguage={locale}
            destination={`${studio}/universes`}
            layout="project-settings"
            universe={universe}
            cover={{
              value: covers.some(({ id: coverId }) => coverId === universe.coverAssetId) ? universe.coverAssetId : null,
              label: t("cover"),
              auto: t("autoCover"),
              items: covers.map((item) => ({ id: item.id, label: item.title || item.name || item.id })),
            }}
            actions={actions}
          />
        ) : actions}
      </section>
    </div>
  );
}
