import { z } from "zod";
import { getDatabase } from "@/db/client";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listExportJobs } from "@/modules/export/jobs";

export function GET(request: Request) {
  return apiResponse(async () => {
    const { id } = await requireApiAccount();
    const url = new URL(request.url);
    const rawUniverseId = url.searchParams.get("universeId");
    const universeId = rawUniverseId ? z.uuid().parse(rawUniverseId) : undefined;
    const items = await listExportJobs(getDatabase(), id, universeId);
    return { items };
  });
}
