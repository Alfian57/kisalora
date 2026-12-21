import { ProjectHubPage } from "../project-hub-page";

export const instant = false;

export default function TrashPage({ searchParams }: PageProps<"/[locale]/studio/trash">) {
  return <ProjectHubPage searchParams={searchParams} view="trash" />;
}
