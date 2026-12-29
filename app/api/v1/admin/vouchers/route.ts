import { getDatabase } from "@/db/client";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { createAdminVoucher, listAdminVouchers, voucherInput } from "@/modules/billing/vouchers";

export function GET() {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    return { items: await listAdminVouchers(getDatabase()) };
  });
}

export function POST(request: Request) {
  return adminSensitiveMutation(request, async (actorId) => {
    const body = voucherInput.parse(await readJson(request));
    return createAdminVoucher(getDatabase(), actorId, body);
  }, 201);
}
