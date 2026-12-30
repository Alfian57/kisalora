import { z } from "zod";
import { getLocale, getMessages } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import {
  listTemplateLibraryListingsPage,
  listUserTemplateLibraryData,
} from "@/modules/template-library/service";
import { TemplateLibraryStudio } from "./template-library-studio";

export const instant = false;

export default async function StudioTemplateLibraryPage({ searchParams }: PageProps<"/[locale]/studio/template-library">) {
  const [locale, { templateLibrary: copy }] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAccount(locale);
  const query = await searchParams;
  const listingId = z.uuid().safeParse(query.listing);
  const tab = !listingId.success && query.tab === "mine" ? "mine" : "browse";
  const search = typeof query.q === "string" ? query.q.trim().slice(0, 120) : "";
  const requestedPage = typeof query.page === "string" ? Number.parseInt(query.page, 10) : 1;
  const page = listingId.success ? 1 : Math.max(1, Math.min(10000, requestedPage || 1));
  const [browsePage, mine] = await Promise.all([
    tab === "browse"
      ? listTemplateLibraryListingsPage({ page, limit: 24, ...(listingId.success ? { listingId: listingId.data } : { q: search }) }, account.id)
      : { items: [], total: 0, page: 1, totalPages: 1, limit: 24 },
    listUserTemplateLibraryData(account.id),
  ]);

  return (
    <TemplateLibraryStudio
      copy={copy}
      locale={locale}
      listings={browsePage.items}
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
