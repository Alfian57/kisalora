import { notFound } from "next/navigation";
import { getMessages, getTranslations } from "next-intl/server";
import { ApiError } from "@/lib/http";
import { listReferences } from "@/modules/story/references";
import { readStoryboard } from "@/modules/story/service";
import { universeId } from "@/modules/universe/schemas";
import styles from "@/app/workspace.module.css";
import { CreativeForm } from "../../creative-controls";
import { ownedUniverse } from "../../owned-universe";

export default async function StoryboardPage({
  params,
}: PageProps<"/[locale]/studio/universes/[id]/stories/[storyId]">) {
  const [{ id, storyId }, { creative: copy }, t] = await Promise.all([params, getMessages(), getTranslations("creative")]);
  if (!universeId.safeParse(storyId).success) notFound();
  const { ownerId, universe, path } = await ownedUniverse(id);
  const [story, references] = await Promise.all([
    readStoryboard(ownerId, storyId).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 404) notFound();
      throw error;
    }),
    listReferences(ownerId, id),
  ]);
  if (story.universeId !== universe.id) notFound();
  const asOptions = (rows: { versionId: string; name: string; approvedAt: Date | null }[]) => rows
    .filter((row) => row.approvedAt).map((row) => ({ value: row.versionId, label: row.name }));
  const locations = asOptions(references.locations);
  const characters = asOptions(references.characters);

  return (
    <>
      <a className={styles.breadcrumb} href={`${path}/stories`}>{copy.stories}</a>
      <h1 className={styles.title}>{story.title}</h1>
      {story.synopsis && <p className={styles.intro}>{story.synopsis}</p>}
      <div className={styles.stack}>
        {story.scenes.map((scene) => (
          <section className={styles.panel} key={scene.id}>
            <h2 className={styles.cardTitle}>{scene.title}</h2>
            {scene.summary && <p className={styles.cardText}>{scene.summary}</p>}
            <p className={styles.cardText}>
              {locations.find(({ value }) => value === scene.locationVersionId)?.label ?? copy.noLocation}
            </p>
            <ol className={styles.grid} role="list">
              {scene.shots.map((shot) => (
                <li className={styles.panel} key={shot.id}>
                  <h3 className={styles.cardTitle}>{shot.title}</h3>
                  <p className={styles.cardText}>{shot.action}</p>
                  {shot.camera && <p className={styles.cardText}>{shot.camera}</p>}
                  <p className={styles.cardText}>
                    {characters.find(({ value }) => value === shot.characterVersionId)?.label ?? copy.noCharacter}
                    {" · "}{t("shotSeconds", { seconds: shot.durationMs / 1000 })}
                  </p>
                </li>
              ))}
            </ol>
            {!universe.archivedAt && (
              <div className={styles.section}>
                <CreativeForm
                  copy={copy}
                  fields={[
                    { kind: "text", name: "title", label: copy.shotTitle, max: 120 },
                    { kind: "textarea", name: "action", label: copy.action, max: 2000 },
                    { kind: "text", name: "camera", label: copy.camera, max: 160, optional: true },
                    { kind: "duration", name: "durationMs", label: copy.duration },
                    { kind: "reference", name: "characterVersionId", label: copy.character, options: characters, optional: true },
                  ]}
                  label={copy.createShot}
                  path={`/api/v1/scenes/${scene.id}/shots`}
                />
              </div>
            )}
          </section>
        ))}
      </div>
      {!universe.archivedAt && (
        <section className={`${styles.panel} ${styles.section}`}>
          <h2 className={styles.cardTitle}>{copy.createScene}</h2>
          <div className={styles.section}>
            <CreativeForm
              copy={copy}
              fields={[
                { kind: "text", name: "title", label: copy.sceneTitle, max: 120 },
                { kind: "textarea", name: "summary", label: copy.description, max: 1000, optional: true },
                { kind: "reference", name: "locationVersionId", label: copy.location, options: locations, optional: true },
              ]}
              label={copy.createScene}
              path={`/api/v1/stories/${storyId}/scenes`}
            />
          </div>
        </section>
      )}
    </>
  );
}
