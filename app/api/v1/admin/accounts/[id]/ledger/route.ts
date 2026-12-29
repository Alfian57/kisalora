import { z } from "zod";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listAccountCreditLedger, listAccountCreditLedgerPage } from "@/modules/admin/operations";

const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const ownerId = z.uuid().parse((await params).id);
    const url = new URL(request.url);
    if (url.searchParams.has("page")) {
      const parsed = pageQuery.parse({
        page: url.searchParams.get("page"),
        limit: url.searchParams.get("limit") ?? undefined,
      });
      return listAccountCreditLedgerPage(ownerId, parsed);
    }
    return listAccountCreditLedger(ownerId);
  });
}
