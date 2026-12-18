import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { changeSubscription } from "@/modules/billing/service";

export function POST(request: Request) {
  return accountMutation(request, (ownerId) => changeSubscription(getDatabase(), ownerId, null));
}
