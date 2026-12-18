import "server-only";
import { apiResponse, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { requireApiAccount } from "./session";

export function accountMutation<T>(request: Request, run: (ownerId: string) => Promise<T>, status = 200) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const { id } = await requireApiAccount();
    return run(id);
  }, status);
}
