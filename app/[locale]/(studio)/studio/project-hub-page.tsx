import { Suspense } from "react";
import { getLocale, getMessages } from "next-intl/server";
import { redirect } from "next/navigation";
import { requireAuthenticatedAccount } from "@/lib/auth/session";
import { getProjectHubPage, projectHubQuery, type ProjectHubView } from "@/modules/universe/hub";
import { listAvailableTemplates } from "@/modules/universe/templates";
import { ProjectHub } from "./hub/project-hub";
import { ProjectHubSkeleton } from "./hub/project-hub-skeleton";

type SearchParams = PageProps<"/[locale]/studio">["searchParams"];

export async function ProjectHubPage({ searchParams, view }: { searchParams: SearchParams; view: ProjectHubView }) {
  const [locale, search, messages] = await Promise.all([getLocale(), searchParams, getMessages()]);
  const account = await requireAuthenticatedAccount(locale);
  if (account.role === "admin") redirect(`/${locale}/admin`);
  if (account.mustChangePassword) {
    if (view !== "all") redirect(`/${locale}/studio`);
    return <Suspense fallback={<ProjectHubSkeleton label={messages.studio.loading} />}><ProjectHub projects={[]} folders={[]} resume={null} total={0} nextCursor={null}
      counts={{ all: 0, favorites: 0, shared: 0, archived: 0 }} view="all" studioCopy={messages.studio} templates={{ personal: [], global: [] }} /></Suspense>;
  }
  const parsed = projectHubQuery.safeParse(Object.fromEntries(Object.entries(search)
    .map(([key, value]) => [key, Array.isArray(value) ? value[0] : value])));
  const query = parsed.success ? parsed.data : projectHubQuery.parse({});
  const [data, templates] = await Promise.all([
    getProjectHubPage(account.id, query, view),
    listAvailableTemplates(account.id),
  ]);
  return <Suspense fallback={<ProjectHubSkeleton label={messages.studio.loading} />}><ProjectHub key={`${view}:${query.q}`} {...data} view={view}
    studioCopy={messages.studio} templates={templates} /></Suspense>;
}
