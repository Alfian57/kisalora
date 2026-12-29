import { adminMutation } from "@/lib/auth/api";
import { requireAdminReauth } from "@/lib/auth/admin-reauth";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { registrationPolicySchema } from "@/modules/account/registration-contracts";
import { getRegistrationPolicy, updateRegistrationPolicy } from "@/modules/account/registration-policy";

export function GET() {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    return getRegistrationPolicy();
  });
}

export function PATCH(request: Request) {
  return adminMutation(request, async (adminId) => {
    const input = registrationPolicySchema.parse(await readJson(request, 65_536));
    await requireAdminReauth();
    return updateRegistrationPolicy(adminId, input);
  });
}
