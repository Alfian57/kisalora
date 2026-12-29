import { getDatabase } from "@/db/client";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listTopUpPacks } from "@/modules/billing/topups";

export function GET() {
  return apiResponse(async () => {
    await requireApiAccount();
    const items = await listTopUpPacks(getDatabase(), { includeInactive: false });
    return {
      items: items.map(({ code, name, credits, priceCents, currency, sortOrder }) => ({
        code,
        name,
        credits,
        priceCents,
        currency,
        sortOrder,
      })),
    };
  });
}
