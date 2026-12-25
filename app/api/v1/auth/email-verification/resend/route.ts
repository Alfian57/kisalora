import { resendVerification } from "@/lib/auth/verification-flow";
import { apiResponse, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";

export function POST(request: Request) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    return resendVerification(request);
  });
}
