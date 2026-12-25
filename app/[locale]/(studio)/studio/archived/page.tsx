import { ProjectHubPage } from "../project-hub-page";

export const instant = false;

export default function ArchivedProjectsPage({ searchParams }: PageProps<"/[locale]/studio/archived">) {
  return <ProjectHubPage searchParams={searchParams} view="archived" />;
}
