import { z } from "zod";
import { getDatabase } from "@/db/client";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { getJob } from "@/modules/generation/service";

export function GET(_request: Request, context: RouteContext<"/api/v1/generation/jobs/[id]">) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    return getJob(getDatabase(), account.id, z.uuid().parse((await context.params).id));
  });
}
