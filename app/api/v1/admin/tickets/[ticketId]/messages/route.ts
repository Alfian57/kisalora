import { z } from "zod";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { adminReplyTicketSchema } from "@/modules/support/ticket-contracts";
import { replyToAdminTicket } from "@/modules/support/tickets";

const idParam = z.uuid();

export function POST(request: Request, context: { params: Promise<{ ticketId: string }> }) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const admin = await requireApiAdminAccount();
    const { ticketId } = await context.params;
    const body = adminReplyTicketSchema.parse(await readJson(request, 24_576));
    return replyToAdminTicket(admin.id, idParam.parse(ticketId), body);
  }, 201);
}
