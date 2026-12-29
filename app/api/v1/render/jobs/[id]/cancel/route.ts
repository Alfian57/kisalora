import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { cancelRenderJob } from "@/modules/render/service";

export function POST(request: Request, context: RouteContext<"/api/v1/render/jobs/[id]/cancel">) {
  return accountMutation(request, async (ownerId) =>
    cancelRenderJob(getDatabase(), ownerId, z.uuid().parse((await context.params).id)));
}
