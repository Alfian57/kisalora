import { z } from "zod";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { userReplyTicketSchema } from "@/modules/support/ticket-contracts";
import { replyToUserTicket } from "@/modules/support/tickets";

const idParam = z.uuid();

export function POST(request: Request, context: { params: Promise<{ ticketId: string }> }) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const account = await requireApiAccount();
    await enforceDbRateLimit({ key: `tickets:reply:${account.id}`, max: 30, windowSeconds: 600 });
    const { ticketId } = await context.params;
    const body = userReplyTicketSchema.parse(await readJson(request, 24_576));
    return replyToUserTicket(account.id, idParam.parse(ticketId), body);
  }, 201);
}
