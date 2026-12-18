import { WorldRecords } from "./world-records";
import { listWorldRecords } from "@/modules/world/service";
import { getMessages, getTranslations } from "next-intl/server";
import { listImages } from "@/modules/asset/service";
import { listReferences } from "@/modules/story/references";
import styles from "@/app/workspace.module.css";
import { CreativeAction, CreativeForm } from "../creative-controls";
import { ownedUniverse } from "../owned-universe";

export default async function WorldPage({ params }: PageProps<"/[locale]/studio/universes/[id]/world">) {
  const [{ id }, { creative: copy, world }, t] = await Promise.all([params, getMessages(), getTranslations("creative")]);
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  const canEdit = role !== "reviewer";
  const [{ locations }, assets, entries] = await Promise.all([listReferences(ownerId, id), listImages(ownerId, id), listWorldRecords(ownerId, id)]);
  const images = assets.filter((asset) => asset.approvedAt).map((asset) => ({
    value: asset.id, label: asset.originalName ?? copy.image,
  }));
  const latest = new Map(locations.map((location) => [location.id, location.version]));

  return (
    <>
      <a className={styles.breadcrumb} href={path}>{universe.name}</a>
      <h1 className={styles.title}>{world.title}</h1>
      <WorldRecords entries={entries} copy={world} creative={copy} images={images} universeId={id} readOnly={Boolean(universe.archivedAt) || !canEdit} />
      <h2 className={styles.cardTitle}>{copy.locations}</h2>
      <p className={styles.intro}>{copy.locationsIntro}</p>
      <div className={styles.grid}>
        {locations.map((location) => (
          <article className={styles.panel} key={location.versionId}>
            <h2 className={styles.cardTitle}>{location.name}</h2>
            <p className={styles.cardText}>{location.description}</p>
            <p className={styles.cardText}>
              {t("version", { version: location.version })} · {location.approvedAt ? copy.approved : copy.draft}
            </p>
            {location.imageId && <a className={styles.secondary} href={`/api/v1/assets/${location.imageId}/content`}>{copy.image}</a>}
            {canEdit && !location.approvedAt && !universe.archivedAt && (
              <CreativeAction copy={copy} label={copy.approve} path={`/api/v1/location-versions/${location.versionId}/approve`} />
            )}
            {canEdit && !universe.archivedAt && latest.get(location.id) === location.version && (
              <details className={styles.section}>
                <summary>{copy.createVersion}</summary>
                <CreativeForm
                  copy={copy}
                  fields={[
                    { kind: "textarea", name: "description", label: copy.description, max: 2000, initial: location.description },
                    { kind: "reference", name: "imageId", label: copy.image, options: images, initial: location.imageId ?? undefined, optional: true },
                  ]}
                  label={copy.createVersion}
                  path={`/api/v1/locations/${location.id}/versions`}
                />
              </details>
            )}
          </article>
        ))}
      </div>
      {canEdit && !universe.archivedAt && (
        <section className={`${styles.panel} ${styles.section}`}>
          <h2 className={styles.cardTitle}>{copy.createLocation}</h2>
          <div className={styles.section}>
            <CreativeForm
              copy={copy}
              fields={[
                { kind: "text", name: "name", label: copy.name, max: 120 },
                { kind: "textarea", name: "description", label: copy.description, max: 2000 },
                { kind: "reference", name: "imageId", label: copy.image, options: images, optional: true },
              ]}
              label={copy.createLocation}
              path={`/api/v1/universes/${id}/locations`}
            />
          </div>
        </section>
      )}
    </>
  );
}
