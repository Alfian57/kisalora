import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminMutation } from "@/lib/auth/api";
import { executeCreditResetSchedule } from "@/modules/credit/reset-scheduler";

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/admin/credit-resets/[id]/run-now">,
) {
  return adminMutation(request, async (actorId) => {
    const id = z.uuid().parse((await context.params).id);
    const now = new Date();
    return executeCreditResetSchedule(getDatabase(), id, {
      triggeredBy: actorId,
      runKeyOverride: `manual:${id}:${now.getTime()}`,
      now,
    });
  });
}
