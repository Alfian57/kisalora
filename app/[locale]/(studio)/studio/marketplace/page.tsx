import { z } from "zod";
import { getDatabase } from "@/db/client";
import { expireAndReadCredit } from "@/modules/credit/ledger";
import { getLocale, getMessages } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import {
  isMarketplaceEligibleCreditSource,
  listMarketplaceListingsPage,
  listUserMarketplaceData,
} from "@/modules/marketplace/service";
import { MarketplaceStudio } from "./marketplace-studio";

export const instant = false;

export default async function StudioMarketplacePage({ searchParams }: PageProps<"/[locale]/studio/marketplace">) {
  const [locale, { marketplace: copy }] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAccount(locale);
  const query = await searchParams;
  const listingId = z.uuid().safeParse(query.listing);
  const tab = !listingId.success && query.tab === "mine" ? "mine" : "browse";
  const search = typeof query.q === "string" ? query.q.trim().slice(0, 120) : "";
  const requestedPage = typeof query.page === "string" ? Number.parseInt(query.page, 10) : 1;
  const page = listingId.success ? 1 : Math.max(1, Math.min(10000, requestedPage || 1));
  const [browsePage, mine, balance] = await Promise.all([
    tab === "browse"
      ? listMarketplaceListingsPage({ page, limit: 24, ...(listingId.success ? { listingId: listingId.data } : { q: search }) }, account.id)
      : { items: [], total: 0, page: 1, totalPages: 1, limit: 24 },
    listUserMarketplaceData(account.id),
    getDatabase().transaction((tx) => expireAndReadCredit(tx, account.id, new Date())),
  ]);
  const eligibleCredits = balance.grants
    .filter((grant) => isMarketplaceEligibleCreditSource(grant.source))
    .reduce((sum, grant) => sum + grant.available, 0);

  return (
    <MarketplaceStudio
      copy={copy}
      locale={locale}
      listings={browsePage.items}
      eligibleCredits={eligibleCredits}
      personalTemplates={mine.personalTemplates}
      myListings={mine.myListings}
      tab={tab}
      search={search}
      page={browsePage.page}
      totalPages={browsePage.totalPages}
      total={browsePage.total}
      pageSize={browsePage.limit}
      focusedListing={listingId.success}
    />
  );
}
