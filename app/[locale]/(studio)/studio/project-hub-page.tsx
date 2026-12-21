import { Suspense } from "react";
import { getLocale } from "next-intl/server";
import { redirect } from "next/navigation";
import { requireAuthenticatedAccount } from "@/lib/auth/session";
import { getProjectHubPage, projectHubQuery, type ProjectHubView } from "@/modules/universe/hub";
import { ProjectHub } from "./hub/project-hub";

type SearchParams = PageProps<"/[locale]/studio">["searchParams"];

export async function ProjectHubPage({ searchParams, view }: { searchParams: SearchParams; view: ProjectHubView }) {
  const [locale, search] = await Promise.all([getLocale(), searchParams]);
  const account = await requireAuthenticatedAccount(locale);
  if (account.role === "admin") redirect(`/${locale}/admin`);
  if (account.mustChangePassword) {
    if (view !== "all") redirect(`/${locale}/studio`);
    return <Suspense fallback={null}><ProjectHub projects={[]} folders={[]} resume={null} total={0} nextCursor={null}
      counts={{ all: 0, favorites: 0, shared: 0, archived: 0, trash: 0 }} view="all" /></Suspense>;
  }
  const parsed = projectHubQuery.safeParse(Object.fromEntries(Object.entries(search)
    .map(([key, value]) => [key, Array.isArray(value) ? value[0] : value])));
  const query = parsed.success ? parsed.data : projectHubQuery.parse({});
  const data = await getProjectHubPage(account.id, query, view);
  return <Suspense fallback={null}><ProjectHub key={`${view}:${query.q}`} {...data} view={view} /></Suspense>;
}
