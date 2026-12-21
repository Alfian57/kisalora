import { z } from "zod";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listAccountCreditLedger } from "@/modules/admin/operations";

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const ownerId = z.uuid().parse((await params).id);
    return listAccountCreditLedger(ownerId);
  });
}
