import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { deleteUserAvatar, uploadUserAvatar } from "@/modules/asset/avatar";

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => {
    await enforceDbRateLimit({
      key: `avatar-upload:${ownerId}`,
      max: 10,
      windowSeconds: 600,
    });
    return uploadUserAvatar(getDatabase(), ownerId, request);
  }, 200);
}

export function DELETE(request: Request) {
  return accountMutation(request, async (ownerId) => deleteUserAvatar(getDatabase(), ownerId), 200);
}
