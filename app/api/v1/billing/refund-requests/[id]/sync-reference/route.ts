import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { syncRefundNetworkReference } from "@/modules/billing/refund-requests";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (ownerId) => {
    await enforceDbRateLimit({
      key: `refund-sync:${ownerId}`,
      max: 5,
      windowSeconds: 600,
    });
    const id = z.uuid().parse((await params).id);
    return syncRefundNetworkReference(getDatabase(), { userId: ownerId, role: "user" }, id);
  });
}
