import { z } from "zod";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiListResponse, readJson, requireSameOrigin } from "@/lib/http";
import { listAdminAccounts } from "@/modules/admin/operations";

const directoryInput = z.strictObject({
  q: z.string().trim().min(2).max(120).optional(),
  cursor: z.uuid().optional(),
});

export function POST(request: Request) {
  return apiListResponse(async () => {
    await requireApiAdminAccount();
    requireSameOrigin(request);
    return listAdminAccounts(directoryInput.parse(await readJson(request, 2048)));
  });
}
