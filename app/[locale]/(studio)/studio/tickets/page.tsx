import { getLocale } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import { userTicketFilterSchema } from "@/modules/support/ticket-contracts";
import { getUserTicketDetail, listUserTickets } from "@/modules/support/tickets";
import { TicketsStudioClient } from "./tickets-studio-client";

export const instant = false;

export default async function StudioTicketsPage() {
  const locale = await getLocale();
  const account = await requireAccount(locale);
  const initial = await listUserTickets(account.id, userTicketFilterSchema.parse({}));
  const initialDetail = initial.items[0]
    ? await getUserTicketDetail(account.id, initial.items[0].id)
    : null;

  return (
    <TicketsStudioClient
      initialItems={initial.items}
      initialNextCursor={initial.nextCursor}
      initialDetail={initialDetail}
      locale={locale}
    />
  );
}
