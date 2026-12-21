import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { getDatabase } from "@/db/client";
import { listModels } from "@/modules/generation/service";

export function GET() {
  return apiResponse(async () => {
    await requireApiAccount();
    return listModels(getDatabase());
  });
}
