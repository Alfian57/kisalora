import { z } from "zod";
import { getDatabase } from "@/db/client";
import { expireAndReadCredit } from "@/modules/credit/ledger";
import { getLocale, getMessages } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import {
  listMarketplaceListings,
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
  const [rows, mine, balance] = await Promise.all([
    tab === "browse" ? listMarketplaceListings({ page, ...(listingId.success ? { listingId: listingId.data } : { q: search }) }, account.id) : [],
    listUserMarketplaceData(account.id),
    getDatabase().transaction((tx) => expireAndReadCredit(tx, account.id, new Date())),
  ]);
  const eligibleCredits = balance.grants.filter((grant) => grant.source !== "WELCOME").reduce((sum, grant) => sum + grant.available, 0);

  return (
    <MarketplaceStudio
      copy={copy}
      locale={locale}
      listings={rows.slice(0, 60)}
      eligibleCredits={eligibleCredits}
      personalTemplates={mine.personalTemplates}
      myListings={mine.myListings}
      tab={tab}
      search={search}
      page={page}
      hasNextPage={rows.length > 60}
      focusedListing={listingId.success}
    />
  );
}
