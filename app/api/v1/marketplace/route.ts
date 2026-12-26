import { z } from "zod";
import { getAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listMarketplaceListings } from "@/modules/marketplace/service";

const marketplaceQuerySchema = z.object({
  category: z.string().trim().min(1).max(48).optional(),
  genre: z.string().trim().min(1).max(80).optional(),
  q: z.string().trim().min(1).max(80).optional(),
  maxPrice: z.coerce.number().int().min(0).max(2000).optional(),
});

export function GET(request: Request) {
  return apiResponse(async () => {
    const account = await getAccount().catch(() => null);
    const url = new URL(request.url);
    const parsed = marketplaceQuerySchema.parse({
      category: url.searchParams.get("category") || undefined,
      genre: url.searchParams.get("genre") || undefined,
      q: url.searchParams.get("q") || undefined,
      maxPrice: url.searchParams.get("maxPrice") || undefined,
    });
    const items = await listMarketplaceListings(parsed, account?.id ?? null);
    return { items };
  });
}
