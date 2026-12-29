import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import {
  getSupportChatMetrics,
  listSupportChatSessions,
  supportChatLogFilterSchema,
} from "@/modules/support/monitoring";

export function GET(request: Request) {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const url = new URL(request.url);
    const filters = supportChatLogFilterSchema.parse({
      status: url.searchParams.get("status") ?? undefined,
      locale: url.searchParams.get("locale") ?? undefined,
      actorType: url.searchParams.get("actorType") ?? undefined,
      q: url.searchParams.get("q") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    const [metrics, list] = await Promise.all([
      getSupportChatMetrics(),
      listSupportChatSessions(filters),
    ]);
    return { metrics, ...list };
  });
}
