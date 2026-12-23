import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { PageLoading } from "@/app/loading-state";
import { projectOptions } from "@/modules/universe/overview";
import { ProjectWorkspace } from "../../chrome/project-workspace";
import { ownedUniverse } from "./owned-universe";

export const instant = false;

async function Project({ children, params }: LayoutProps<"/[locale]/studio/universes/[id]">) {
  const { id } = await params;
  const { universe, ownerId, path, role } = await ownedUniverse(id);
  const projects = await projectOptions(ownerId);
  return <ProjectWorkspace key={id} project={{ id, name: universe.name, path, role, archived: Boolean(universe.archivedAt) }}
    projects={projects}>
    {children}
  </ProjectWorkspace>;
}

export default async function ProjectLayout(props: LayoutProps<"/[locale]/studio/universes/[id]">) {
  const t = await getTranslations("studio");
  return <Suspense fallback={<PageLoading label={t("loading")} />}>
    <Project {...props} />
  </Suspense>;
}
