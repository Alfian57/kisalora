import { randomUUID } from "node:crypto";
import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { idempotencyKey } from "@/modules/generation/contracts";
import { purchaseMarketplaceListing } from "@/modules/marketplace/service";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (buyerId) => {
    await enforceDbRateLimit({
      key: `marketplace-buy:${buyerId}`,
      max: 20,
      windowSeconds: 60,
    });
    const listingId = z.uuid().parse((await params).id);
    const rawKey = request.headers.get("idempotency-key")?.trim() || `mkt-buy-${listingId}-${randomUUID()}`;
    const key = idempotencyKey.parse(rawKey);
    const input = z.strictObject({ expectedPriceCredits: z.number().int().nonnegative().optional() })
      .parse(request.body ? await readJson(request) : {});
    return purchaseMarketplaceListing(buyerId, listingId, key, new Date(), input.expectedPriceCredits);
  });
}
