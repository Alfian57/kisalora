import { z } from "zod";
import { getDatabase } from "@/db/client";
import { ApiError } from "@/lib/api-error";
import { requireApiAppealAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { getActiveAccountBan } from "@/modules/account/moderation";
import { getExportJob } from "@/modules/export/jobs";

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiResponse(async () => {
    const { id: ownerId } = await requireApiAppealAccount();
    const jobId = z.uuid().parse((await params).id);
    const db = getDatabase();
    const job = await getExportJob(db, ownerId, jobId);
    if (job.kind !== "account_export" && await getActiveAccountBan(ownerId, db)) {
      throw new ApiError(403, "ACCOUNT_BANNED", "errors.accountBanned");
    }
    return job;
  });
}
