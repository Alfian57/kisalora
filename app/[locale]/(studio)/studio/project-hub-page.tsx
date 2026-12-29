import { Suspense } from "react";
import { getLocale, getMessages } from "next-intl/server";
import { redirect } from "next/navigation";
import { requireAuthenticatedAccount } from "@/lib/auth/session";
import { readPortfolioWorkspace } from "@/modules/portfolio/service";
import { getProjectHubPage, projectHubQuery, type ProjectHubView } from "@/modules/universe/hub";
import { getDatabase } from "@/db/client";
import { and, eq, isNull } from "drizzle-orm";
import { user, universes } from "@/db/schema";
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
    return <Suspense fallback={<ProjectHubSkeleton label={messages.studio.loading} />}><ProjectHub projects={[]} folders={[]} resume={null} total={0} page={1} totalPages={1} limit={24} nextCursor={null}
      counts={{ all: 0, favorites: 0, shared: 0, archived: 0 }} view="all" studioCopy={messages.studio}
      portfolioCopy={messages.portfolio} portfolio={{ profile: null, entries: {} }}
      templates={{ personal: [], global: [] }} /></Suspense>;
  }
  const parsed = projectHubQuery.safeParse(Object.fromEntries(Object.entries(search)
    .map(([key, value]) => [key, Array.isArray(value) ? value[0] : value])));
  const query = parsed.success ? parsed.data : projectHubQuery.parse({});
  const db = getDatabase();
  const [[onboarding], [existing]] = await Promise.all([
    db.select({ completed: user.onboardingCompletedAt, seeded: user.sampleProjectSeededAt }).from(user).where(eq(user.id, account.id)),
    db.select({ id: universes.id }).from(universes).where(and(eq(universes.ownerUserId, account.id), isNull(universes.deletedAt))).limit(1),
  ]);
  if (!onboarding?.completed && !onboarding?.seeded && !existing) redirect(`/${locale}/onboarding`);
  const [data, templates, portfolioWorkspace] = await Promise.all([
    getProjectHubPage(account.id, query, view),
    listAvailableTemplates(account.id),
    readPortfolioWorkspace(account.id),
  ]);
  const entries = Object.fromEntries(
    portfolioWorkspace.entries.map(({ universeId, title, preview, published }) => [
      universeId,
      { title, preview, published },
    ]),
  );
  return <Suspense fallback={<ProjectHubSkeleton label={messages.studio.loading} />}><ProjectHub key={view} {...data} view={view}
    studioCopy={messages.studio} portfolioCopy={messages.portfolio}
    portfolio={{ profile: portfolioWorkspace.profile, entries }}
    templates={templates} /></Suspense>;
}
