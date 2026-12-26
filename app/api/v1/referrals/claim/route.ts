import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { claimReferralInput } from "@/modules/referral/contracts";
import { claimReferralCodePostSignup } from "@/modules/referral/service";

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => {
    const { code } = claimReferralInput.parse(await readJson(request));
    const ip = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
    return claimReferralCodePostSignup(getDatabase(), ownerId, code, ip);
  });
}
