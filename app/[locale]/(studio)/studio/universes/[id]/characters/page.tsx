import { referenceSlots } from "@/db/schema";
import { getMessages, getTranslations } from "next-intl/server";
import { listImages } from "@/modules/asset/service";
import { listReferences } from "@/modules/story/references";
import styles from "@/app/workspace.module.css";
import { CreativeAction, CreativeForm } from "../creative-controls";
import { ownedUniverse } from "../owned-universe";

export default async function CharactersPage({ params }: PageProps<"/[locale]/studio/universes/[id]/characters">) {
  const [{ id }, { creative: copy, characterKit }, t] = await Promise.all([params, getMessages(), getTranslations("creative")]);
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  const canEdit = role !== "reviewer";
  const [{ characters }, assets] = await Promise.all([listReferences(ownerId, id), listImages(ownerId, id)]);
  const images = assets.filter((asset) => asset.approvedAt).map((asset) => ({
    value: asset.id, label: asset.originalName ?? copy.image,
  }));
  const latest = new Map(characters.map((character) => [character.id, character.version]));

  return (
    <>
      <a className={styles.breadcrumb} href={path}>{universe.name}</a>
      <h1 className={styles.title}>{copy.characters}</h1>
      <p className={styles.intro}>{copy.charactersIntro}</p>
      <div className={styles.grid}>
        {characters.map((character) => (
          <article className={styles.panel} key={character.versionId}>
            <h2 className={styles.cardTitle}>{character.name}</h2>
            <p className={styles.cardText}>{character.identity}</p>
            {character.appearance && <p className={styles.cardText}>{character.appearance}</p>}
            <p className={styles.cardText}>
              {t("version", { version: character.version })} · {character.approvedAt ? copy.approved : copy.draft}
            </p>
            {character.imageId && <a className={styles.secondary} href={`/api/v1/assets/${character.imageId}/content`}>{copy.image}</a>}
            <details className={styles.section}>
              <summary>{characterKit.title}</summary>
              <p>{characterKit.description}</p>
              <ul className={styles.stack}>
                {referenceSlots.map((slot) => {
                  const selected = character.slots.find((ref) => ref.slot === slot);
                  return <li key={slot}>
                    {selected && <a href={`/api/v1/assets/${selected.assetId}/content`}>{characterKit[slot]}</a>}
                    {canEdit && !character.approvedAt && !universe.archivedAt && <CreativeForm copy={copy}
                      label={characterKit.save} path={`/api/v1/character-versions/${character.versionId}/references`}
                      fields={[{ kind: "reference", name: "assetId", label: characterKit[slot], options: images, optional: true,
                        initial: selected?.assetId }]} extra={{ slot }} />}
                  </li>;
                })}
              </ul>
            </details>
            {canEdit && !character.approvedAt && !universe.archivedAt && (
              <CreativeAction copy={copy} label={copy.approve} path={`/api/v1/character-versions/${character.versionId}/approve`} />
            )}
            {canEdit && !universe.archivedAt && latest.get(character.id) === character.version && (
              <details className={styles.section}>
                <summary>{copy.createVersion}</summary>
                <CreativeForm
                  copy={copy}
                  fields={[
                    { kind: "textarea", name: "identity", label: copy.identity, max: 2000, initial: character.identity },
                    { kind: "textarea", name: "appearance", label: copy.appearance, max: 2000, initial: character.appearance, optional: true },
                    { kind: "reference", name: "imageId", label: copy.image, options: images, initial: character.imageId ?? undefined, optional: true },
                  ]}
                  label={copy.createVersion}
                  path={`/api/v1/characters/${character.id}/versions`}
                />
              </details>
            )}
          </article>
        ))}
      </div>
      {canEdit && !universe.archivedAt && (
        <section className={`${styles.panel} ${styles.section}`}>
          <h2 className={styles.cardTitle}>{copy.createCharacter}</h2>
          <div className={styles.section}>
            <CreativeForm
              copy={copy}
              fields={[
                { kind: "text", name: "name", label: copy.name, max: 120 },
                { kind: "textarea", name: "identity", label: copy.identity, max: 2000 },
                { kind: "textarea", name: "appearance", label: copy.appearance, max: 2000, optional: true },
                { kind: "reference", name: "imageId", label: copy.image, options: images, optional: true },
              ]}
              label={copy.createCharacter}
              path={`/api/v1/universes/${id}/characters`}
            />
          </div>
        </section>
      )}
    </>
  );
}
