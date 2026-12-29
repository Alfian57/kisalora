import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { resolveClientIp } from "@/lib/net/client-ip";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { claimReferralInput } from "@/modules/referral/contracts";
import { claimReferralCodePostSignup } from "@/modules/referral/service";

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => {
    await enforceDbRateLimit({
      key: `referral-claim:${ownerId}`,
      max: 10,
      windowSeconds: 3600,
    });
    const { code } = claimReferralInput.parse(await readJson(request));
    const ip = resolveClientIp(request.headers);
    return claimReferralCodePostSignup(getDatabase(), ownerId, code, ip);
  });
}
