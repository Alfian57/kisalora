import { adminSensitiveMutation } from "@/lib/auth/api";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { createPlanVersion, listPlanVersions, planVersionInput } from "@/modules/admin/plans";

export function GET() {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    return listPlanVersions();
  });
}

export function POST(request: Request) {
  return adminSensitiveMutation(request, async (adminId) =>
    createPlanVersion(adminId, planVersionInput.parse(await readJson(request))), 201);
}
