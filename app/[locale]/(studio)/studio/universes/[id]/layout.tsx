import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { listStories } from "@/modules/story/service";
import { getProjectPreferences } from "@/modules/universe/hub";
import { projectOptions } from "@/modules/universe/overview";
import { ProjectWorkspace } from "../../chrome/project-workspace";
import styles from "../../chrome/studio.module.css";
import { ownedUniverse } from "./owned-universe";

export const instant = false;

async function Project({ children, params }: LayoutProps<"/[locale]/studio/universes/[id]">) {
  const { id } = await params;
  const { universe, ownerId, path, role } = await ownedUniverse(id);
  const [projects, stories, preferences] = await Promise.all([
    projectOptions(ownerId), listStories(ownerId, id), getProjectPreferences(ownerId, id),
  ]);
  return <ProjectWorkspace key={id} project={{ id, name: universe.name, path, role, archived: Boolean(universe.archivedAt) }}
    projects={projects} episodes={stories.map(({ id, title, season, episode }) => ({ id, title, season, episode }))}
    recentId={preferences?.lastStoryId}>
    {children}
  </ProjectWorkspace>;
}

export default async function ProjectLayout(props: LayoutProps<"/[locale]/studio/universes/[id]">) {
  const t = await getTranslations("studio");
  return <Suspense fallback={<p className={styles.loading} role="status">{t("loading")}</p>}>
    <Project {...props} />
  </Suspense>;
}
