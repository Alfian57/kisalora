import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { scheduleSubscription } from "@/modules/billing/service";

export function POST(request: Request) {
  return accountMutation(request, (ownerId) => scheduleSubscription(getDatabase(), ownerId, null));
}
