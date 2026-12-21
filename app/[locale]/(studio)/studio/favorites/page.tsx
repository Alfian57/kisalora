import { ProjectHubPage } from "../project-hub-page";

export const instant = false;

export default function FavoritesPage({ searchParams }: PageProps<"/[locale]/studio/favorites">) {
  return <ProjectHubPage searchParams={searchParams} view="favorites" />;
}
