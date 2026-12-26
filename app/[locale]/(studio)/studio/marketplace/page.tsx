import Link from "next/link";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { expireAndReadCredit } from "@/modules/credit/ledger";
import { getLocale, getMessages } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import {
  listMarketplaceListings,
  listUserMarketplaceData,
} from "@/modules/marketplace/service";
import styles from "@/app/workspace.module.css";
import { MarketplaceStudio } from "./marketplace-studio";

export const instant = false;

export default async function StudioMarketplacePage({ searchParams }: { searchParams: Promise<{ page?: string; listing?: string }> }) {
  const [locale, { marketplace: copy }] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAccount(locale);
  const query = await searchParams;
  const page = Math.max(1, Math.min(10000, Number.parseInt(query.page ?? "1", 10) || 1));
  const listingId = z.uuid().safeParse(query.listing);
  const [rows, mine, balance] = await Promise.all([
    listMarketplaceListings({ page, ...(listingId.success ? { listingId: listingId.data } : {}) }, account.id),
    listUserMarketplaceData(account.id),
    getDatabase().transaction((tx) => expireAndReadCredit(tx, account.id, new Date())),
  ]);
  const eligibleCredits = balance.grants.filter((grant) => grant.source !== "WELCOME").reduce((sum, grant) => sum + grant.available, 0);
  const listings = rows.slice(0, 60);

  return (
    <>
      <h1 className={styles.title}>{copy.title}</h1>
      <p className={styles.intro}>{copy.subtitle}</p>
      <MarketplaceStudio
        copy={copy}
        locale={locale}
        listings={listings}
        eligibleCredits={eligibleCredits}
        personalTemplates={mine.personalTemplates}
        myListings={mine.myListings}
      />
      <nav className={styles.actions}>
        {listingId.success && <Link href={`/${locale}/studio/marketplace`}>{copy.browseTab}</Link>}
        {!listingId.success && page > 1 && <Link href={`?page=${page - 1}`}>{copy.previousPage}</Link>}
        {!listingId.success && rows.length > 60 && <Link href={`?page=${page + 1}`}>{copy.nextPage}</Link>}
      </nav>
    </>
  );
}
