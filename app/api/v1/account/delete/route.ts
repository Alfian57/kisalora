import { accountSelfServiceMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { deleteAccountInput, deleteUserAccount } from "@/modules/account/privacy";

export function POST(request: Request) {
  return accountSelfServiceMutation(request, async (ownerId) => {
    await enforceDbRateLimit({
      key: `account-delete:${ownerId}`,
      max: 5,
      windowSeconds: 900,
    });
    const input = deleteAccountInput.parse(await readJson(request));
    return deleteUserAccount(ownerId, input);
  });
}
