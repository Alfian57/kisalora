import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { withdrawUserRefundRequest } from "@/modules/billing/refund-requests";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (ownerId) => {
    const id = z.uuid().parse((await params).id);
    return withdrawUserRefundRequest(getDatabase(), ownerId, id);
  });
}
