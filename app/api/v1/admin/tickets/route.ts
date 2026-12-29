import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { adminTicketFilterSchema } from "@/modules/support/ticket-contracts";
import { getAdminTicketMetrics, listAdminTickets } from "@/modules/support/tickets";

export function GET(request: Request) {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const url = new URL(request.url);
    const filters = adminTicketFilterSchema.parse({
      status: url.searchParams.get("status") ?? undefined,
      priority: url.searchParams.get("priority") ?? undefined,
      category: url.searchParams.get("category") ?? undefined,
      q: url.searchParams.get("q") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    const [metrics, list] = await Promise.all([
      getAdminTicketMetrics(),
      listAdminTickets(filters),
    ]);
    return { metrics, ...list };
  });
}
