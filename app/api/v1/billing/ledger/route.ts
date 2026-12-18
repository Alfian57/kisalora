import { getDatabase } from "@/db/client";
import { requireApiAccount } from "@/lib/auth/session";
import { apiListResponse } from "@/lib/http";
import { readLedger } from "@/modules/credit/usage";
import { pageInput } from "@/modules/generation/contracts";

export function GET(request: Request) {
  return apiListResponse(async () => {
    const account = await requireApiAccount();
    return readLedger(getDatabase(), account.id, pageInput.parse(Object.fromEntries(new URL(request.url).searchParams)));
  });
}
