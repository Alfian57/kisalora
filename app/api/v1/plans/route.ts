import { apiResponse } from "@/lib/http";
import { plansCatalog } from "@/modules/plans/catalog";

export function GET() {
  return apiResponse(() => plansCatalog);
}
