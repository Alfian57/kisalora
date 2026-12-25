import { apiResponse } from "@/lib/http";
import { activePlanCatalog } from "@/modules/plans/service";

export function GET() {
  return apiResponse(activePlanCatalog);
}
