import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminMutation } from "@/lib/auth/api";
import { syncRefundNetworkReference } from "@/modules/billing/refund-requests";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminMutation(request, async (adminId) => {
    const id = z.uuid().parse((await params).id);
    return syncRefundNetworkReference(getDatabase(), { userId: adminId, role: "admin" }, id);
  });
}
