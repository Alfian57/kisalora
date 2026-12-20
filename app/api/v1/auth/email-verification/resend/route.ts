import { resendVerification } from "@/lib/auth/verification-flow";
import { apiResponse, requireSameOrigin } from "@/lib/http";

export function POST(request: Request) {
  return apiResponse(() => {
    requireSameOrigin(request);
    return resendVerification(request);
  });
}
