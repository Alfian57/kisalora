import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { deleteUserAvatar, uploadUserAvatar } from "@/modules/asset/avatar";

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => uploadUserAvatar(getDatabase(), ownerId, request), 200);
}

export function DELETE(request: Request) {
  return accountMutation(request, async (ownerId) => deleteUserAvatar(getDatabase(), ownerId), 200);
}
