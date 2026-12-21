import { Suspense } from "react";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import { listPortfolioProjects, readPortfolioWorkspace } from "@/modules/portfolio/service";
import { universeId } from "@/modules/universe/schemas";
import chrome from "../chrome/studio.module.css";
import { PortfolioWorkspace } from "./portfolio-controls";

type SearchParams = PageProps<"/[locale]/studio/portfolio">["searchParams"];

async function PortfolioSettingsContent({ searchParams }: { searchParams: SearchParams }) {
  const [locale, { portfolio, studio }, search] = await Promise.all([getLocale(), getMessages(), searchParams]);
  const account = await requireAccount(locale);
  const cursor = universeId.safeParse(search.cursor).data;
  const [{ profile, entries }, { items, nextCursor }] = await Promise.all([
    readPortfolioWorkspace(account.id), listPortfolioProjects(account.id, cursor, 20),
  ]);
  const byUniverse = new Map(entries.map((entry) => [entry.universeId, entry]));
  const projects = items.map(({ id, name }) => ({ id, name, entry: byUniverse.get(id) }));
  return <PortfolioWorkspace copy={portfolio} locale={locale} newProjectLabel={studio.new} projects={projects}
    profile={profile} cursor={cursor} nextCursor={nextCursor} />;
}

export const instant = false;

export default async function PortfolioSettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getTranslations("portfolio");
  return <Suspense fallback={<p role="status" className={chrome.loading}>{t("loading")}</p>}>
    <PortfolioSettingsContent searchParams={searchParams} />
  </Suspense>;
}
