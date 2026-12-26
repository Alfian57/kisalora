import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { customReferralCodeInput } from "@/modules/referral/contracts";
import { updateCustomReferralCode } from "@/modules/referral/service";

export function PATCH(request: Request) {
  return accountMutation(request, async (ownerId) => {
    const { code } = customReferralCodeInput.parse(await readJson(request));
    return updateCustomReferralCode(getDatabase(), ownerId, code);
  });
}
