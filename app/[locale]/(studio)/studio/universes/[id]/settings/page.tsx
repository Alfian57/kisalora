import { redirect } from "next/navigation";
import { getMessages, getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { getDatabase } from "@/db/client";
import { paymentAvailable } from "@/lib/config";
import { listActiveProjectPasses } from "@/modules/billing/project-pass";
import { readUniversePortfolioEditor } from "@/modules/portfolio/service";
import { coverOptions } from "@/modules/universe/overview";
import { ProjectPassPanel } from "../../../billing/project-pass-panel";
import { SaveTemplateButton } from "../../../save-template-dialog";
import { UniverseForm } from "../../../universe-form";
import { UniverseStateButton } from "../../../universe-state-button";
import { CreativeAction } from "../creative-controls";
import { ownedUniverse } from "../owned-universe";
import styles from "../overview.module.css";
import { CreativeConfigEditor } from "./creative-config-editor";
import { PortfolioPublisher } from "./portfolio-publisher";
import { ProjectThumbnailCard } from "./project-thumbnail-card";

export const instant = false;

export default async function UniverseSettingsPage({ params }: PageProps<"/[locale]/studio/universes/[id]/settings">) {
  const [{ id, locale }, { studio: copy, creative, projectPass }, t, at] = await Promise.all([
    params, getMessages(), getTranslations("hub"), getTranslations("analytics"),
  ]);
  const { ownerId, universe, path, role } = await ownedUniverse(id);
  if (role !== "owner") redirect(path);

  const studio = `/${locale}/studio`;
  const [covers, activePasses, portfolioEditor] = await Promise.all([
    !universe.archivedAt ? coverOptions(ownerId, id) : Promise.resolve([]),
    paymentAvailable() ? listActiveProjectPasses(getDatabase(), ownerId) : Promise.resolve([]),
    !universe.archivedAt ? readUniversePortfolioEditor(ownerId, id).catch(() => null) : Promise.resolve(null),
  ]);
  const universePasses = activePasses
    .filter((pass) => pass.universeId === id)
    .map((pass) => ({
      id: pass.id,
      universeId: pass.universeId,
      universeName: pass.universeName,
      expiresAt: pass.expiresAt.toISOString(),
    }));
  const validCoverId = covers.some(({ id: coverId }) => coverId === universe.coverAssetId)
    ? universe.coverAssetId
    : null;

  return (
    <div className={styles.settingsPage}>
      <div className={styles.settingsHeader}>
        <div className={styles.settingsHero}>
          <h1><Icon name="settings" size={21} />{t("settings")}</h1>
          <p>{at("settingsSubtitle")}</p>
        </div>
      </div>

      {!universe.archivedAt && (
        <ProjectThumbnailCard
          universeId={id}
          universeName={universe.name}
          revision={universe.revision}
          currentCoverId={validCoverId}
          covers={covers.map((item) => ({ id: item.id, label: item.title || item.name || item.id }))}
        />
      )}

      {!universe.archivedAt && (
        <section className={styles.settings} aria-labelledby="project-settings-form">
          <h2 className={styles.settingsTitle} id="project-settings-form">
            <Icon name="edit" size={17} />{t("projectInfo")}
          </h2>
          <UniverseForm
            copy={copy}
            defaultLanguage={locale}
            destination={`${studio}/universes`}
            layout="project-settings"
            universe={universe}
          />
        </section>
      )}

      {!universe.archivedAt && (
        <CreativeConfigEditor
          universeId={id}
          initialRevision={universe.revision}
          initialConfig={universe.creativeConfig}
        />
      )}

      {!universe.archivedAt && paymentAvailable() && (
        <ProjectPassPanel
          copy={projectPass}
          locale={locale === "id" ? "id" : "en"}
          universes={[{ id, name: universe.name }]}
          activePasses={universePasses}
        />
      )}

      {!universe.archivedAt && portfolioEditor && (
        <PortfolioPublisher
          universeId={id}
          universeName={universe.name}
          universeDescription={universe.description}
          profile={portfolioEditor.profile}
          entry={portfolioEditor.entry}
          media={portfolioEditor.availableMedia}
        />
      )}

      <section className={styles.panel} aria-labelledby="project-portability">
        <div className={styles.panelHead}>
          <h2 id="project-portability"><Icon name="copy" size={17} />{at("portabilityTitle")}</h2>
          <p>{at("portabilitySubtitle")}</p>
        </div>
        <div className={styles.settingRows}>
          <div className={styles.settingRow}>
            <div className={styles.settingRowInfo}>
              <strong>{at("templateItemTitle")}</strong>
              <p>{at("templateItemDesc")}</p>
            </div>
            <SaveTemplateButton target={{ id, name: universe.name, description: universe.description, genre: universe.genre }} />
          </div>
          <div className={styles.settingRow}>
            <div className={styles.settingRowInfo}>
              <strong>{at("exportItemTitle")}</strong>
              <p>{at("exportItemDesc")}</p>
            </div>
            <CreativeAction copy={creative} file={`kisalora-${id}.json`} label={t("exportData")} path={`/api/v1/universes/${id}/exports`} />
          </div>
        </div>
      </section>

      <section className={`${styles.panel} ${styles.dangerCard}`} aria-labelledby="project-danger-zone">
        <div className={styles.panelHead}>
          <h2 id="project-danger-zone"><Icon name="trash" size={17} />{at("dangerZoneTitle")}</h2>
          <p>{at("dangerZoneSubtitle")}</p>
        </div>
        <div className={styles.settingRows}>
          <div className={styles.settingRow}>
            <div className={styles.settingRowInfo}>
              <strong>{at("archiveItemTitle")}</strong>
              <p>{at("archiveItemDesc")}</p>
            </div>
            {!universe.archivedAt
              ? <UniverseStateButton action="archive" destination={studio} failed={copy.unavailable} id={id} label={copy.archive} />
              : <UniverseStateButton action="restore" destination={path} failed={copy.unavailable} id={id} label={copy.restore} />}
          </div>
          <div className={styles.settingRow}>
            <div className={styles.settingRowInfo}>
              <strong>{at("deleteItemTitle")}</strong>
              <p>{at("deleteItemDesc")}</p>
            </div>
            <UniverseStateButton
              action="delete"
              confirmation={{ message: copy.confirmTrash, subject: universe.name }}
              destination={studio}
              failed={copy.unavailable}
              id={id}
              label={copy.trash}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
