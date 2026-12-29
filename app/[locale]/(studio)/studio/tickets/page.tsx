import { getLocale } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import { parsePageParam } from "@/lib/pagination";
import { userTicketFilterSchema } from "@/modules/support/ticket-contracts";
import { getUserTicketDetail, listUserTickets } from "@/modules/support/tickets";
import { TicketsStudioClient } from "./tickets-studio-client";

export const instant = false;

export default async function StudioTicketsPage({
  searchParams,
}: PageProps<"/[locale]/studio/tickets">) {
  const [locale, query] = await Promise.all([getLocale(), searchParams]);
  const account = await requireAccount(locale);
  const parsedStatus = userTicketFilterSchema.shape.status.safeParse(query.status);
  const parsedSearch = userTicketFilterSchema.shape.q.safeParse(query.q);
  const initialStatus = parsedStatus.success ? parsedStatus.data : "all";
  const initialSearch = parsedSearch.success ? parsedSearch.data ?? "" : "";
  const requestedPage = parsePageParam(query.page, 1);
  const initial = await listUserTickets(account.id, userTicketFilterSchema.parse({
    status: initialStatus,
    q: initialSearch,
    page: requestedPage,
  }));
  const initialDetail = initial.items[0]
    ? await getUserTicketDetail(account.id, initial.items[0].id)
    : null;

  return (
    <TicketsStudioClient
      initialItems={initial.items}
      initialPage={initial.page}
      initialTotal={initial.total}
      initialTotalPages={initial.totalPages}
      pageSize={initial.limit}
      initialDetail={initialDetail}
      initialStatus={initialStatus}
      initialSearch={initialSearch}
      locale={locale}
    />
  );
}
