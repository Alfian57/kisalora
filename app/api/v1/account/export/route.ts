import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { exportJobs } from "@/db/schema";
import { accountSelfServiceMutation } from "@/lib/auth/api";
import { requireApiAppealAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { requestAccountDataExport } from "@/modules/account/privacy";
import { idempotencyKey } from "@/modules/generation/contracts";

export function GET() {
  return apiResponse(async () => {
    const { id } = await requireApiAppealAccount();
    const items = await getDatabase()
      .select()
      .from(exportJobs)
      .where(and(eq(exportJobs.ownerUserId, id), eq(exportJobs.kind, "account_export")))
      .orderBy(desc(exportJobs.createdAt))
      .limit(10);
    return { items };
  });
}

export function POST(request: Request) {
  return accountSelfServiceMutation(
    request,
    async (ownerId) => {
      const rawKey = request.headers.get("idempotency-key")?.trim() || `account-export-${randomUUID()}`;
      const key = idempotencyKey.parse(rawKey);
      return requestAccountDataExport(ownerId, key);
    },
    202,
  );
}
