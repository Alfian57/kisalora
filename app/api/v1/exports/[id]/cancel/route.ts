import { z } from "zod";
import { getDatabase } from "@/db/client";
import { ApiError } from "@/lib/api-error";
import { accountSelfServiceMutation } from "@/lib/auth/api";
import { getActiveAccountBan } from "@/modules/account/moderation";
import { cancelExportJob, getExportJob } from "@/modules/export/jobs";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountSelfServiceMutation(request, async (ownerId) => {
    const jobId = z.uuid().parse((await params).id);
    const db = getDatabase();
    if (await getActiveAccountBan(ownerId, db)) {
      const existing = await getExportJob(db, ownerId, jobId);
      if (existing.kind !== "account_export") {
        throw new ApiError(403, "ACCOUNT_BANNED", "errors.accountBanned");
      }
    }
    return cancelExportJob(db, ownerId, jobId);
  });
}
