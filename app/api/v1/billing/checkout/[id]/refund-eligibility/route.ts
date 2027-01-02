import { z } from "zod";
import { getDatabase } from "@/db/client";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { evaluateCheckoutRefundEligibility } from "@/modules/billing/refund-requests";

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const id = z.uuid().parse((await params).id);
    return evaluateCheckoutRefundEligibility(getDatabase(), account.id, id);
  });
}
