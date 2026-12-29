import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { topUpCodes } from "@/modules/billing/contracts";
import { listTopUpPacks, updateAdminTopUpPack, updateTopUpPackInput } from "@/modules/billing/topups";

const adminPatchSchema = updateTopUpPackInput.extend({
  code: z.enum(topUpCodes),
});

export function GET() {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const items = await listTopUpPacks(getDatabase(), { includeInactive: true });
    return { items };
  });
}

export function PATCH(request: Request) {
  return adminSensitiveMutation(request, async (actorId) => {
    const { code, ...patch } = adminPatchSchema.parse(await readJson(request));
    return updateAdminTopUpPack(getDatabase(), actorId, code, patch);
  });
}
