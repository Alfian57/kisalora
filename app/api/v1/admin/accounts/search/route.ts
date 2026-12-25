import { z } from "zod";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { suggestAccounts } from "@/modules/admin/operations";

const searchInput = z.strictObject({ q: z.string().trim().min(2).max(120) });

export function POST(request: Request) {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    requireSameOrigin(request);
    const { q } = searchInput.parse(await readJson(request, 2048));
    return suggestAccounts(q);
  });
}
