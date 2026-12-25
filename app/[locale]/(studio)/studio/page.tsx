import { ProjectHubPage } from "./project-hub-page";

export const instant = false;

export default function StudioPage({ searchParams }: PageProps<"/[locale]/studio">) {
  return <ProjectHubPage searchParams={searchParams} view="all" />;
}
