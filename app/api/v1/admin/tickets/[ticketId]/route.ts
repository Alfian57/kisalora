import { z } from "zod";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { adminUpdateTicketSchema } from "@/modules/support/ticket-contracts";
import { getAdminTicketDetail, updateAdminTicket } from "@/modules/support/tickets";

const idParam = z.uuid();

export function GET(_request: Request, context: { params: Promise<{ ticketId: string }> }) {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const { ticketId } = await context.params;
    return getAdminTicketDetail(idParam.parse(ticketId));
  });
}

export function PATCH(request: Request, context: { params: Promise<{ ticketId: string }> }) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const admin = await requireApiAdminAccount();
    const { ticketId } = await context.params;
    const body = adminUpdateTicketSchema.parse(await readJson(request, 4_096));
    return updateAdminTicket(admin.id, idParam.parse(ticketId), body);
  });
}
