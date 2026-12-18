import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { requestCancellation } from "@/modules/generation/service";

export function POST(request: Request, context: RouteContext<"/api/v1/generation/jobs/[id]/cancel">) {
  return accountMutation(request, async (ownerId) =>
    requestCancellation(getDatabase(), ownerId, z.uuid().parse((await context.params).id)), 202);
}
