import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { changePlanInput } from "@/modules/billing/contracts";
import { changeSubscription } from "@/modules/billing/service";

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => {
    const parsed = changePlanInput.parse(await readJson(request));
    return changeSubscription(getDatabase(), ownerId, parsed.code, new Date(), parsed.interval);
  });
}
