import { getMessages } from "next-intl/server";
import { listStories } from "@/modules/story/service";
import styles from "@/app/workspace.module.css";
import { CreativeForm } from "../creative-controls";
import { ownedUniverse } from "../owned-universe";

export default async function StoriesPage({ params }: PageProps<"/[locale]/studio/universes/[id]/stories">) {
  const [{ id }, { creative: copy }] = await Promise.all([params, getMessages()]);
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  const stories = await listStories(ownerId, id);
  return (
    <>
      <a className={styles.breadcrumb} href={path}>{universe.name}</a>
      <h1 className={styles.title}>{copy.stories}</h1>
      <p className={styles.intro}>{copy.storiesIntro}</p>
      <div className={styles.grid}>
        {stories.map((story) => (
          <article className={styles.panel} key={story.id}>
            <h2 className={styles.cardTitle}>{story.title}</h2>
            {story.synopsis && <p className={styles.cardText}>{story.synopsis}</p>}
            <a className={styles.secondary} href={`${path}/stories/${story.id}`}>{copy.storyboard}</a>
          </article>
        ))}
      </div>
      {role !== "reviewer" && !universe.archivedAt && (
        <section className={`${styles.panel} ${styles.section}`}>
          <h2 className={styles.cardTitle}>{copy.createStory}</h2>
          <div className={styles.section}>
            <CreativeForm
              copy={copy}
              fields={[
                { kind: "text", name: "title", label: copy.title, max: 120 },
                { kind: "textarea", name: "synopsis", label: copy.synopsis, max: 2000, optional: true },
              ]}
              label={copy.createStory}
              path={`/api/v1/universes/${id}/stories`}
            />
          </div>
        </section>
      )}
    </>
  );
}
