import "server-only";
import { apiResponse, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { requireAdminReauth } from "./admin-reauth";
import { requireApiAccount, requireApiAdminAccount } from "./session";

export function accountMutation<T>(request: Request, run: (ownerId: string) => Promise<T>, status = 200) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const { id } = await requireApiAccount();
    return run(id);
  }, status);
}

export function adminMutation<T>(request: Request, run: (adminId: string) => Promise<T>, status = 200) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const { id } = await requireApiAdminAccount();
    return run(id);
  }, status);
}

/**
 * Guard for high-risk admin mutations (AI provider credentials, spend limits, provider endpoints):
 * enforces same-origin, maintenance gate, admin role, AND step-up re-authentication (15-min TTL).
 */
export function adminSensitiveMutation<T>(request: Request, run: (adminId: string) => Promise<T>, status = 200) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const { id } = await requireApiAdminAccount();
    await requireAdminReauth();
    return run(id);
  }, status);
}
