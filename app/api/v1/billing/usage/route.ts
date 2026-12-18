import { getDatabase } from "@/db/client";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { readUsage } from "@/modules/credit/usage";

export function GET() {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    return readUsage(getDatabase(), account.id);
  });
}
