import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { auditLogFilterSchema, listConfigAuditLogs } from "@/modules/admin/audit";

export function GET(request: Request) {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const url = new URL(request.url);
    const filters = auditLogFilterSchema.parse({
      entityType: url.searchParams.get("entityType") || undefined,
      action: url.searchParams.get("action") || undefined,
      actorUserId: url.searchParams.get("actorUserId") || undefined,
      from: url.searchParams.get("from") || undefined,
      to: url.searchParams.get("to") || undefined,
      q: url.searchParams.get("q") || undefined,
      cursor: url.searchParams.get("cursor") || undefined,
      page: url.searchParams.get("page") || undefined,
      limit: url.searchParams.get("limit") || undefined,
    });
    return listConfigAuditLogs(filters);
  });
}
