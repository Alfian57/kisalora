import { z } from "zod";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiListResponse } from "@/lib/http";
import { listAdminBanAppeals } from "@/modules/account/moderation";

export function GET(request: Request) {
  return apiListResponse(async () => {
    await requireApiAdminAccount();
    const query = new URL(request.url).searchParams;
    const options = z.object({ page: z.coerce.number().int().min(1).max(10000), limit: z.coerce.number().int().min(1).max(100) })
      .parse({ page: query.get("page") ?? 1, limit: query.get("limit") ?? 20 });
    return listAdminBanAppeals(options);
  });
}
