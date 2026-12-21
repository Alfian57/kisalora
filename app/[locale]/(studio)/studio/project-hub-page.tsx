import { Suspense } from "react";
import { getLocale } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import { getProjectHubPage, projectHubQuery, type ProjectHubView } from "@/modules/universe/hub";
import { ProjectHub } from "./hub/project-hub";

type SearchParams = PageProps<"/[locale]/studio">["searchParams"];

export async function ProjectHubPage({ searchParams, view }: { searchParams: SearchParams; view: ProjectHubView }) {
  const [locale, search] = await Promise.all([getLocale(), searchParams]);
  const account = await requireAccount(locale);
  const parsed = projectHubQuery.safeParse(Object.fromEntries(Object.entries(search)
    .map(([key, value]) => [key, Array.isArray(value) ? value[0] : value])));
  const query = parsed.success ? parsed.data : projectHubQuery.parse({});
  const data = await getProjectHubPage(account.id, query, view);
  return <Suspense fallback={null}><ProjectHub key={`${view}:${query.q}`} {...data} view={view} /></Suspense>;
}
