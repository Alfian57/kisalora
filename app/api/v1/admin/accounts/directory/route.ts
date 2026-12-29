import { z } from "zod";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiListResponse, readJson, requireSameOrigin } from "@/lib/http";
import { listAdminAccounts } from "@/modules/admin/operations";
import { accountStatusFilterSchema } from "@/modules/account/moderation-contracts";

const directoryInput = z.strictObject({
  q: z.string().trim().min(2).max(120).optional(),
  cursor: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  status: accountStatusFilterSchema.optional(),
});

export function POST(request: Request) {
  return apiListResponse(async () => {
    await requireApiAdminAccount();
    requireSameOrigin(request);
    return listAdminAccounts(directoryInput.parse(await readJson(request, 2048)));
  });
}
