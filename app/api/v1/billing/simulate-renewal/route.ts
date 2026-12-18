import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { renewalInput } from "@/modules/billing/contracts";
import { simulateRenewal } from "@/modules/billing/service";

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => simulateRenewal(
    getDatabase(), ownerId, new Date(renewalInput.parse(await readJson(request)).periodEnd),
  ));
}
