import { getDatabase } from "@/db/client";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listModelsForAccount } from "@/modules/generation/service";

export async function GET() {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    return listModelsForAccount(getDatabase(), account.id);
  });
}
