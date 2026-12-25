import { z } from "zod";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { lookupAccounts } from "@/modules/admin/operations";

const searchInput = z.string().trim().min(2).max(120);

export function GET(request: Request) {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const query = searchInput.safeParse(new URL(request.url).searchParams.get("q") ?? "");
    return query.success ? lookupAccounts(query.data) : [];
  });
}
