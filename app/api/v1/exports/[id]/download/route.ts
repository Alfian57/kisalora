import { z } from "zod";
import { getDatabase } from "@/db/client";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { openExportJobDownload } from "@/modules/export/jobs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: ownerId } = await requireApiAccount();
    const jobId = z.uuid().parse((await params).id);
    return await openExportJobDownload(getDatabase(), ownerId, jobId);
  } catch (error) {
    return apiResponse(() => {
      throw error;
    });
  }
}
