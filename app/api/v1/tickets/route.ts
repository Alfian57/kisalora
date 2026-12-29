import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import {
  createTicketSchema,
  userTicketFilterSchema,
} from "@/modules/support/ticket-contracts";
import { createUserTicket, listUserTickets } from "@/modules/support/tickets";

export function GET(request: Request) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const url = new URL(request.url);
    const filters = userTicketFilterSchema.parse({
      status: url.searchParams.get("status") ?? undefined,
      q: url.searchParams.get("q") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    return listUserTickets(account.id, filters);
  });
}

export function POST(request: Request) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const account = await requireApiAccount();
    await enforceDbRateLimit({ key: `tickets:create:${account.id}`, max: 10, windowSeconds: 3600 });
    const body = createTicketSchema.parse(await readJson(request, 24_576));
    return createUserTicket(account.id, body);
  }, 201);
}
