import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { adminRefundDecisionInput } from "@/modules/billing/refund-contracts";
import { decideAdminRefundRequest } from "@/modules/billing/refund-requests";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminSensitiveMutation(request, async (adminId) => {
    const id = z.uuid().parse((await params).id);
    const input = adminRefundDecisionInput.parse(await readJson(request, 4096));
    return decideAdminRefundRequest(getDatabase(), adminId, id, input);
  });
}
