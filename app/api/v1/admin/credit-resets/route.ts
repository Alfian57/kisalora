import { getDatabase } from "@/db/client";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import {
  createCreditResetSchedule,
  creditResetScheduleInput,
  listCreditResetSchedules,
} from "@/modules/credit/reset-scheduler";

export function GET() {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const items = await listCreditResetSchedules(getDatabase());
    return { items };
  });
}

export function POST(request: Request) {
  return adminSensitiveMutation(request, async (actorId) => {
    const body = creditResetScheduleInput.parse(await readJson(request));
    return createCreditResetSchedule(getDatabase(), actorId, body);
  }, 201);
}
