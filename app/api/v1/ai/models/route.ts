import { z } from "zod";
import { getDatabase } from "@/db/client";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listModelsForAccount } from "@/modules/generation/service";

export async function GET(request?: Request) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const universeId = z.uuid().optional().parse(request ? new URL(request.url).searchParams.get("universeId") ?? undefined : undefined);
    return listModelsForAccount(getDatabase(), account.id, universeId);
  });
}
