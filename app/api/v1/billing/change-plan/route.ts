import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { changePlanInput } from "@/modules/billing/contracts";
import { scheduleSubscription } from "@/modules/billing/service";

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => scheduleSubscription(
    getDatabase(), ownerId, changePlanInput.parse(await readJson(request)).code,
  ));
}
