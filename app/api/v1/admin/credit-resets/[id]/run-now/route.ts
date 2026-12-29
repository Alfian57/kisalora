import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { recordConfigAudit } from "@/modules/admin/audit-writer";
import { executeCreditResetSchedule } from "@/modules/credit/reset-scheduler";

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/admin/credit-resets/[id]/run-now">,
) {
  return adminSensitiveMutation(request, async (actorId) => {
    await enforceDbRateLimit({
      key: `admin:credit-reset:run:${actorId}`,
      max: 10,
      windowSeconds: 60,
    });
    const id = z.uuid().parse((await context.params).id);
    const now = new Date();
    const db = getDatabase();
    const result = await executeCreditResetSchedule(db, id, {
      triggeredBy: actorId,
      runKeyOverride: `manual:${id}:${now.getTime()}`,
      now,
    });
    await db.transaction((tx) =>
      recordConfigAudit(tx, {
        actorUserId: actorId,
        action: "admin.credit_reset.run_now",
        entityType: "credit_reset_schedule",
        entityId: id,
        summary: `Triggered manual credit reset schedule ${id}`,
        extra: { runId: result.run.id, replenishedUsers: result.run.replenishedUsers, duplicate: result.duplicate },
      }),
    );
    return result;
  });
}
