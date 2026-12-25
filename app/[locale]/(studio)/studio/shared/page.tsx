import { ProjectHubPage } from "../project-hub-page";

export const instant = false;

export default function SharedProjectsPage({ searchParams }: PageProps<"/[locale]/studio/shared">) {
  return <ProjectHubPage searchParams={searchParams} view="shared" />;
}
