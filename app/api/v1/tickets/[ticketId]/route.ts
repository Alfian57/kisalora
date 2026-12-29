import { z } from "zod";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { userUpdateTicketSchema } from "@/modules/support/ticket-contracts";
import { getUserTicketDetail, updateUserTicketStatus } from "@/modules/support/tickets";

const idParam = z.uuid();

export function GET(_request: Request, context: { params: Promise<{ ticketId: string }> }) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const { ticketId } = await context.params;
    return getUserTicketDetail(account.id, idParam.parse(ticketId));
  });
}

export function PATCH(request: Request, context: { params: Promise<{ ticketId: string }> }) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const account = await requireApiAccount();
    await enforceDbRateLimit({ key: `tickets:update:${account.id}`, max: 20, windowSeconds: 600 });
    const { ticketId } = await context.params;
    const body = userUpdateTicketSchema.parse(await readJson(request, 4_096));
    return updateUserTicketStatus(account.id, idParam.parse(ticketId), body);
  });
}
