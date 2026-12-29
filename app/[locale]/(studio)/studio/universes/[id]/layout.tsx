import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { AppShellSkeleton } from "@/app/studio-skeletons";
import { normalizeCreativeConfig } from "@/modules/universe/creative-config";
import { projectOptions } from "@/modules/universe/overview";
import { ProjectWorkspace } from "../../chrome/project-workspace";
import { ownedUniverse } from "./owned-universe";

export const instant = false;

async function Project({ children, params }: LayoutProps<"/[locale]/studio/universes/[id]">) {
  const { id } = await params;
  const { universe, ownerId, path, role } = await ownedUniverse(id);
  const projects = await projectOptions(ownerId);
  const creativeConfig = normalizeCreativeConfig(universe.creativeConfig);
  return (
    <ProjectWorkspace
      key={id}
      project={{
        id,
        name: universe.name,
        path,
        role,
        archived: Boolean(universe.archivedAt),
        accentColor: creativeConfig.accentColor,
      }}
      projects={projects}
    >
      {children}
    </ProjectWorkspace>
  );
}

export default async function ProjectLayout(props: LayoutProps<"/[locale]/studio/universes/[id]">) {
  const t = await getTranslations("studio");
  return <Suspense fallback={<AppShellSkeleton label={t("loading")} variant="project" />}>
    <Project {...props} />
  </Suspense>;
}
