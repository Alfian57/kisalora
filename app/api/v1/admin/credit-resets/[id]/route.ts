import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import {
  creditResetScheduleInput,
  deleteCreditResetSchedule,
  updateCreditResetSchedule,
} from "@/modules/credit/reset-scheduler";

const patchSchema = creditResetScheduleInput.partial();

export function PATCH(
  request: Request,
  context: RouteContext<"/api/v1/admin/credit-resets/[id]">,
) {
  return adminSensitiveMutation(request, async (actorId) => {
    const id = z.uuid().parse((await context.params).id);
    const body = patchSchema.parse(await readJson(request));
    return updateCreditResetSchedule(getDatabase(), actorId, id, body);
  });
}

export function DELETE(
  request: Request,
  context: RouteContext<"/api/v1/admin/credit-resets/[id]">,
) {
  return adminSensitiveMutation(request, async (actorId) => {
    const id = z.uuid().parse((await context.params).id);
    return deleteCreditResetSchedule(getDatabase(), actorId, id);
  });
}
