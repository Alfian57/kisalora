import { z } from "zod";
import { getDatabase } from "@/db/client";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { getExportJob } from "@/modules/export/jobs";

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiResponse(async () => {
    const { id: ownerId } = await requireApiAccount();
    const jobId = z.uuid().parse((await params).id);
    return getExportJob(getDatabase(), ownerId, jobId);
  });
}
