import { z } from "zod";
import { getDatabase } from "@/db/client";
import { ApiError } from "@/lib/api-error";
import { requireApiAppealAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { getActiveAccountBan } from "@/modules/account/moderation";
import { getExportJob, openExportJobDownload } from "@/modules/export/jobs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: ownerId } = await requireApiAppealAccount();
    const jobId = z.uuid().parse((await params).id);
    const db = getDatabase();
    if (await getActiveAccountBan(ownerId, db)) {
      const job = await getExportJob(db, ownerId, jobId);
      if (job.kind !== "account_export") {
        throw new ApiError(403, "ACCOUNT_BANNED", "errors.accountBanned");
      }
    }
    return await openExportJobDownload(db, ownerId, jobId);
  } catch (error) {
    return apiResponse(() => {
      throw error;
    });
  }
}
