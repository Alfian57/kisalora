import { Suspense } from "react";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { z } from "zod";
import { HubPageSkeleton } from "@/app/studio-skeletons";
import { requireAccount } from "@/lib/auth/session";
import { listPublishedPortfolios, readPortfolioWorkspace } from "@/modules/portfolio/service";
import { PortfolioWorkspace } from "./portfolio-controls";

type SearchParams = PageProps<"/[locale]/studio/portfolio">["searchParams"];

const pageSchema = z.coerce.number().int().min(1).default(1);

async function PortfolioSettingsContent({ searchParams }: { searchParams: SearchParams }) {
  const [locale, { portfolio }, search] = await Promise.all([getLocale(), getMessages(), searchParams]);
  const account = await requireAccount(locale);
  const parsedPage = pageSchema.safeParse(Array.isArray(search.page) ? search.page[0] : search.page);
  const requestedPage = parsedPage.success ? parsedPage.data : 1;
  const [{ profile, entries }, community] = await Promise.all([
    readPortfolioWorkspace(account.id),
    listPublishedPortfolios({ viewerId: account.id, page: requestedPage, pageSize: 12, excludeOwn: true }),
  ]);

  return (
    <PortfolioWorkspace
      copy={portfolio}
      locale={locale}
      tab={search.tab === "mine" ? "mine" : "community"}
      profile={profile}
      myEntries={entries.map((e) => ({
        ...e,
        updatedAt: e.updatedAt.toISOString(),
      }))}
      community={{
        ...community,
        items: community.items.map((item) => ({
          ...item,
          updatedAt: item.updatedAt.toISOString(),
        })),
      }}
    />
  );
}

export const instant = false;

export default async function PortfolioSettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getTranslations("portfolio");
  return (
    <Suspense fallback={<HubPageSkeleton label={t("loading")} variant="profile" tabs={2} />}>
      <PortfolioSettingsContent searchParams={searchParams} />
    </Suspense>
  );
}
